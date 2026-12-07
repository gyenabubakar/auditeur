import { AuditAdapterError } from '~/errors.ts';
import { sealHash } from '~/seal-hash.ts';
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
} from '~/adapter.ts';
import { memoryKeyStore } from './key-store.ts';
import { MemoryTx, refuseDeadlock, waitFor } from './tx.ts';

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
  // Each tenant's chain head lock: the end of the queue of those holding or waiting for it,
  // and the transactions in that queue.
  const headLocks = new Map<string, { tail: Promise<void>; txs: Set<MemoryTx> }>();

  /** Waits for the tenant's chain head, then holds it until the returned release is called. */
  async function lockHead(tenantId: string, tx: MemoryTx | null): Promise<() => void> {
    const queue = headLocks.get(tenantId) ?? { tail: Promise.resolve(), txs: new Set() };
    const previous = queue.tail;
    const ahead = [...queue.txs];
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });

    const tail = previous.then(() => held);

    // Before joining the queue, so nothing ever waits behind a caller that gave up.
    refuseDeadlock(tx, ahead);
    queue.tail = tail;
    if (tx !== null) queue.txs.add(tx);
    headLocks.set(tenantId, queue);
    await waitFor(tx, ahead, previous);

    return () => {
      release();
      if (tx !== null) queue.txs.delete(tx);
      if (queue.tail === tail) headLocks.delete(tenantId);
    };
  }

  function finish(tx: MemoryTx, state: 'committed' | 'rolled back'): void {
    if (tx.state !== 'open') throw new AuditAdapterError(`The transaction is already ${tx.state}`);

    if (state === 'committed') {
      for (const row of tx.rows) {
        committed.set(entryKey(row.tenantId, row.id), row);

        if (row.index.idempotencyKey !== null) {
          byIdempotencyKey.set(entryKey(row.tenantId, row.index.idempotencyKey), row);
        }
      }
    } else {
      for (const undo of tx.onRollback.reverse()) undo();
    }

    for (const key of tx.reserved) reservations.delete(key);

    tx.state = state;

    for (const release of tx.releases) release();

    tx.finish();
  }

  /**
   * Seals the transaction's new entries before it commits, holding each tenant's head until it
   * ends, as Postgres does. A rollback puts the heads back.
   */
  async function sealInline(tx: MemoryTx, rows: StoredEntry[]): Promise<void> {
    for (const tenantId of [...new Set(rows.map((row) => row.tenantId))].sort()) {
      if (!tx.heldTenants.has(tenantId)) {
        tx.releases.push(await lockHead(tenantId, tx));
        tx.heldTenants.add(tenantId);

        const before = heads.get(tenantId);

        tx.onRollback.push(() => {
          if (before === undefined) heads.delete(tenantId);
          else heads.set(tenantId, before);
        });
      }

      await sealTenant(
        tenantId,
        rows.filter((row) => row.tenantId === tenantId),
      );
    }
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
      await waitFor(tx, [reservation.tx], reservation.tx.finished);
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

  function pendingOf(tenantId: string): StoredEntry[] {
    return [...committed.values()]
      .filter((entry) => entry.tenantId === tenantId && entry.seal === null)
      .sort(byPosition);
  }

  async function sealTenant(tenantId: string, pending: StoredEntry[]): Promise<SealResult> {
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

    async insert(tx, rows, insertOptions) {
      const own = tx === null || (options.acceptAnyTx === true && !(tx instanceof MemoryTx));

      if (own) return adapter.transaction((fresh) => adapter.insert(fresh, rows, insertOptions));

      if (!(tx instanceof MemoryTx)) {
        throw new AuditAdapterError(
          'The memory adapter expects a transaction from adapter.transaction()',
        );
      }

      if (tx.state !== 'open') {
        throw new AuditAdapterError(`The transaction is already ${tx.state}`);
      }

      const before = tx.rows.length;
      const results = await insertAll(tx, rows);

      if (insertOptions?.seal !== true) return results;

      const added = tx.rows.slice(before);

      await sealInline(tx, added);

      return results.map((result) => {
        const row = result.inserted
          ? added.find((entry) => entry.id === result.entry.id)
          : undefined;

        return row === undefined ? result : { ...result, entry: copy(row) };
      });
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

    async seal(tenantId, sealOptions: SealOptions) {
      // A sealer or an inline writer holds the head: skip it, as Postgres does with `skip locked`.
      if (headLocks.has(tenantId)) {
        return { sealed: 0, lastSequence: heads.get(tenantId)?.sequence ?? null };
      }

      const release = await lockHead(tenantId, null);

      try {
        return await sealTenant(tenantId, pendingOf(tenantId).slice(0, sealOptions.limit));
      } finally {
        release();
      }
    },

    async pendingTenants(sealOptions) {
      const oldest = new Map<string, StoredEntry>();

      for (const entry of [...committed.values()].sort(byPosition)) {
        if (entry.seal === null && !oldest.has(entry.tenantId)) oldest.set(entry.tenantId, entry);
      }

      return [...oldest.keys()].slice(0, sealOptions.limit);
    },

    async health() {
      const pending = [...committed.values()].filter((entry) => entry.seal === null);
      const oldest = pending.sort(byPosition)[0];

      return {
        pending: pending.length,
        oldestPendingMs:
          oldest === undefined ? null : clock().getTime() - Date.parse(oldest.recordedAt),
        problems: [],
      };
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
