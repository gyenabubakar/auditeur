import { AuditAdapterError } from '../errors.ts';
import { sealHash } from '../seal-hash.ts';
import { memoryKeyStore } from './key-store.ts';
import type {
  DatabaseAdapter,
  InsertResult,
  KeyEncryptionKey,
  KeyStore,
  NewEntry,
  ScanOptions,
  SealOptions,
  SealResult,
  StoredEntry,
} from '../adapter.ts';

/** A transaction of the memory adapter. Get one from `adapter.transaction()`. */
export class MemoryTx {
  state: 'open' | 'committed' | 'rolled back' = 'open';
  readonly rows: StoredEntry[] = [];
  readonly reserved: string[] = [];
  readonly finished: Promise<void>;
  finish!: () => void;

  constructor() {
    this.finished = new Promise((resolve) => {
      this.finish = resolve;
    });
  }
}

export interface MemoryAdapterOptions {
  /** The database clock. Tests can fix it. */
  clock?: () => Date;
  /**
   * Treat a transaction from another database (such as the app's Drizzle `tx`) as no
   * transaction, and write at once. For tests of app code that passes its own `tx`.
   */
  acceptAnyTx?: boolean;
}

export interface MemoryAdapter extends DatabaseAdapter<MemoryTx> {
  /** Runs `fn` in a transaction: commits when it resolves, rolls back when it throws. */
  transaction<T>(fn: (tx: MemoryTx) => Promise<T>): Promise<T>;
  keyStore(kek: KeyEncryptionKey): KeyStore<MemoryTx>;
  /** Every committed entry, in every tenant, oldest first. For tests. */
  entries(): StoredEntry[];
}

interface Reservation {
  tx: MemoryTx;
  entry: StoredEntry;
}

interface ChainHead {
  sequence: number;
  hash: string;
}

/**
 * Keeps entries in memory, with the same guarantees as a real database: transactions,
 * all-or-nothing inserts, idempotency that never aborts the caller, and sealing.
 */
export function memoryAdapter(options: MemoryAdapterOptions = {}): MemoryAdapter {
  const clock = options.clock ?? (() => new Date());
  const committed = new Map<string, StoredEntry>();
  const byIdempotencyKey = new Map<string, StoredEntry>();
  const reservations = new Map<string, Reservation>();
  const heads = new Map<string, ChainHead>();

  const sealLocks = new Map<string, Promise<unknown>>();

  function finish(tx: MemoryTx, state: 'committed' | 'rolled back'): void {
    if (tx.state !== 'open') throw new AuditAdapterError(`The transaction is already ${tx.state}`);

    if (state === 'committed') {
      for (const row of tx.rows) {
        committed.set(entryKey(row.tenantId, row.id), row);

        if (row.index.idempotencyKey !== null) {
          byIdempotencyKey.set(entryKey(row.tenantId, row.index.idempotencyKey), row);
        }
      }
    }

    for (const key of tx.reserved) reservations.delete(key);

    tx.state = state;
    tx.finish();
  }

  async function insertOne(tx: MemoryTx, row: NewEntry): Promise<InsertResult> {
    const key =
      row.index.idempotencyKey === null ? null : entryKey(row.tenantId, row.index.idempotencyKey);

    while (key !== null) {
      const existing = byIdempotencyKey.get(key);

      if (existing !== undefined) return { entry: copy(existing), inserted: false };

      const reservation = reservations.get(key);

      if (reservation === undefined) break;

      if (reservation.tx === tx) return { entry: copy(reservation.entry), inserted: false };

      // Postgres makes the second insert wait on the unique index; do the same.
      await reservation.tx.finished;
    }

    if (
      committed.has(entryKey(row.tenantId, row.id)) ||
      tx.rows.some((r) => r.id === row.id && r.tenantId === row.tenantId)
    ) {
      throw new AuditAdapterError(`An entry with id ${row.id} already exists in ${row.tenantId}`);
    }

    const entry = stored(row, clock());

    tx.rows.push(entry);

    if (key !== null) {
      reservations.set(key, { tx, entry });
      tx.reserved.push(key);
    }

    return { entry: copy(entry), inserted: true };
  }

  async function insertAll(tx: MemoryTx, rows: NewEntry[]): Promise<InsertResult[]> {
    const savedRows = tx.rows.length;
    const savedReserved = tx.reserved.length;
    const results: InsertResult[] = [];

    try {
      for (const row of rows) results.push(await insertOne(tx, row));
    } catch (error) {
      for (const key of tx.reserved.splice(savedReserved)) reservations.delete(key);

      tx.rows.splice(savedRows);

      throw error;
    }

    return results;
  }

  async function sealTenant(tenantId: string, limit: number): Promise<SealResult> {
    const pending = [...committed.values()]
      .filter((entry) => entry.tenantId === tenantId && entry.seal === null)
      .sort(byPosition)
      .slice(0, limit);
    let head = heads.get(tenantId) ?? null;

    for (const entry of pending) {
      const sequence = (head?.sequence ?? 0) + 1;
      const prevHash = head?.hash ?? null;
      const hash = await sealHash({
        tenantId,
        sequence,
        eventId: entry.id,
        recordedAt: entry.recordedAt,
        bodyHash: entry.bodyHash,
        prevHash,
      });

      entry.seal = { sequence, prevHash, hash, sealedAt: msIso(clock()) };
      head = { sequence, hash };
      heads.set(tenantId, head);
    }

    return { sealed: pending.length, lastSequence: head?.sequence ?? null };
  }

  const adapter: MemoryAdapter = {
    capabilities: { transactions: 'interactive', sealing: 'both', maxBatch: null },

    async transaction(fn) {
      const tx = new MemoryTx();
      let result: Awaited<ReturnType<typeof fn>>;

      try {
        result = await fn(tx);
      } catch (error) {
        if (tx.state === 'open') finish(tx, 'rolled back');

        throw error;
      }

      finish(tx, 'committed');

      return result;
    },

    async insert(tx, rows) {
      const own = tx === null || (options.acceptAnyTx === true && !(tx instanceof MemoryTx));

      if (own) return adapter.transaction((fresh) => insertAll(fresh, rows));

      if (!(tx instanceof MemoryTx)) {
        throw new AuditAdapterError(
          'The memory adapter expects a transaction from adapter.transaction()',
        );
      }

      if (tx.state !== 'open') {
        throw new AuditAdapterError(`The transaction is already ${tx.state}`);
      }

      return insertAll(tx, rows);
    },

    entries: () => [...committed.values()].sort(byPosition).map(copy),

    async getById(tenantId, id) {
      const entry = committed.get(entryKey(tenantId, id));

      return entry === undefined ? null : copy(entry);
    },

    async scan(tenantId, scanOptions: ScanOptions) {
      const entries = [...committed.values()]
        .filter((entry) => entry.tenantId === tenantId)
        .sort(byPosition);
      let start = 0;

      if (scanOptions.afterId !== undefined) {
        const index = entries.findIndex((entry) => entry.id === scanOptions.afterId);

        if (index === -1) {
          throw new AuditAdapterError(`No entry ${scanOptions.afterId} in ${tenantId}`);
        }

        start = index + 1;
      }

      return entries.slice(start, start + scanOptions.limit).map(copy);
    },

    seal(tenantId, sealOptions: SealOptions) {
      const previous = sealLocks.get(tenantId) ?? Promise.resolve();
      const run = previous.then(() => sealTenant(tenantId, sealOptions.limit));

      sealLocks.set(
        tenantId,
        run.catch(() => undefined),
      );

      return run;
    },

    keyStore: (kek) => memoryKeyStore(kek),
  };

  return adapter;
}

function stored(row: NewEntry, now: Date): StoredEntry {
  return {
    tenantId: row.tenantId,
    id: row.id,
    format: row.format,
    body: row.body.slice(),
    bodyHash: row.bodyHash,
    index: structuredClone(row.index),
    recordedAt: msIso(now),
    seal: null,
  };
}

function copy(entry: StoredEntry): StoredEntry {
  return {
    ...entry,
    body: entry.body.slice(),
    index: structuredClone(entry.index),
    seal: entry.seal === null ? null : { ...entry.seal },
  };
}

function byPosition(a: StoredEntry, b: StoredEntry): number {
  if (a.recordedAt !== b.recordedAt) return a.recordedAt < b.recordedAt ? -1 : 1;

  if (a.id === b.id) return 0;

  return a.id < b.id ? -1 : 1;
}

/** The database clock, truncated to milliseconds (spec section 6.2). */
function msIso(date: Date): string {
  return new Date(Math.floor(date.getTime())).toISOString();
}

function entryKey(tenantId: string, id: string): string {
  return `${tenantId}\u0000${id}`;
}
