import { AuditAdapterError } from '~/errors.ts';
import { sealHash } from '~/seal-hash.ts';
import type {
  ChainHead,
  ChainLink,
  Checkpoint,
  DatabaseAdapter,
  InsertResult,
  IntakeEntry,
  KeyEncryptionKey,
  KeyStore,
  NewEntry,
  Recorded,
  ScanOptions,
  SealOptions,
  SealResult,
  StoredEntry,
  SubjectRef,
  Tamper,
} from '~/adapter.ts';
import { memoryDelivery } from './delivery.ts';
import { memoryKeyStore } from './key-store.ts';
import { memoryLifecycle } from './lifecycle.ts';
import { matches, page } from './query.ts';
import { MemoryTx, refuseDeadlock, waitFor } from './tx.ts';
import type { MemoryKeyStore } from './key-store.ts';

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
  keyStore(kek: KeyEncryptionKey, readWith?: readonly KeyEncryptionKey[]): KeyStore<MemoryTx>;
  /** Every committed entry, in every tenant, oldest first. For tests. */
  entries(): StoredEntry[];
  /**
   * Changes stored data behind the adapter's back, as someone with database access could.
   * For tests that check `verify()` catches it.
   */
  readonly tamper: Tamper;
}

interface Reservation {
  tx: MemoryTx;
  entry: StoredEntry;
}

type Link = Omit<ChainLink, 'entry'>;

/** A tenant due a checkpoint, and since when its first unsigned seal has waited. */
interface DueTenant {
  tenantId: string;
  since: string;
}

/**
 * Keeps entries in memory, with the same guarantees as a real database: transactions,
 * all-or-nothing inserts, idempotency that never aborts the caller, and sealing.
 */
export function memoryAdapter(options: MemoryAdapterOptions = {}): MemoryAdapter {
  const clock = options.clock ?? (() => new Date());
  const startedAt = msIso(clock());
  const committed = new Map<string, StoredEntry>();
  const byIdempotencyKey = new Map<string, StoredEntry>();
  const reservations = new Map<string, Reservation>();

  const heads = new Map<string, ChainHead>();
  /** Each tenant's seals, by sequence. */
  const chains = new Map<string, Map<number, Link>>();
  /** Committed entries waiting for the sealer. */
  const pending = new Set<string>();
  const checkpoints = new Map<string, Map<number, Checkpoint>>();
  /** Each receipt's `disagrees`. */
  const receipts = new Map<string, boolean>();
  /** `tenant \0 email HMAC \0 subject`, as the Postgres subjects table holds them. */
  const directory = new Set<string>();
  const erasedAt = new Map<string, string>();
  const refs = new Map<string, readonly SubjectRef[]>();
  let keyStore: MemoryKeyStore | undefined;
  /** Committed outbox entries, oldest first. */
  const outbox: IntakeEntry[] = [];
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
      outbox.push(...tx.intake);

      for (const row of tx.rows) {
        committed.set(entryKey(row.tenantId, row.id), row);

        if (row.seal === null) pending.add(entryKey(row.tenantId, row.id));

        refs.set(entryKey(row.tenantId, row.id), tx.refs.get(entryKey(row.tenantId, row.id)) ?? []);

        for (const listed of tx.directories.get(entryKey(row.tenantId, row.id)) ?? []) {
          directory.add(`${row.tenantId}\u0000${listed.emailHmac}\u0000${listed.subjectId}`);
        }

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

          for (const sequence of chainOf(tenantId).keys()) {
            if (sequence > (before?.sequence ?? 0)) chainOf(tenantId).delete(sequence);
          }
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
    tx.directories.set(entryKey(row.tenantId, row.id), row.directory);
    tx.refs.set(entryKey(row.tenantId, row.id), row.subjects);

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
    return [...pending]
      .map((key) => committed.get(key)!)
      .filter((entry) => entry.tenantId === tenantId)
      .sort(byPosition);
  }

  function chainOf(tenantId: string): Map<number, Link> {
    let chain = chains.get(tenantId);

    if (chain === undefined) {
      chain = new Map();
      chains.set(tenantId, chain);
    }

    return chain;
  }

  function checkpointsOf(tenantId: string): Map<number, Checkpoint> {
    let list = checkpoints.get(tenantId);

    if (list === undefined) {
      list = new Map();
      checkpoints.set(tenantId, list);
    }

    return list;
  }

  function sortedCheckpoints(tenantId: string): Checkpoint[] {
    return [...checkpointsOf(tenantId).values()].sort((a, b) => a.sequence - b.sequence);
  }

  function receiptKey(anchor: string, tenantId: string, sequence: number): string {
    return `${anchor}\u0000${tenantId}\u0000${sequence}`;
  }

  function unanchoredOf(anchor: string): Checkpoint[] {
    return [...checkpoints.values()]
      .flatMap((list) => [...list.values()])
      .filter(
        (checkpoint) => !receipts.has(receiptKey(anchor, checkpoint.tenantId, checkpoint.sequence)),
      )
      .sort(
        (a, b) =>
          a.createdAt.localeCompare(b.createdAt) ||
          a.tenantId.localeCompare(b.tenantId) ||
          a.sequence - b.sequence,
      );
  }

  function entryOf(tenantId: string, id: string): StoredEntry {
    const entry = committed.get(entryKey(tenantId, id));

    if (entry === undefined) throw new AuditAdapterError(`No entry ${id} in ${tenantId}`);

    return entry;
  }

  async function sealTenant(tenantId: string, entries: StoredEntry[]): Promise<SealResult> {
    let head = heads.get(tenantId) ?? null;

    for (const entry of entries) {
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
      chainOf(tenantId).set(sequence, { eventId: entry.id, ...entry.seal });
      pending.delete(entryKey(tenantId, entry.id));
      head = { sequence, hash };
      heads.set(tenantId, head);
    }

    return { sealed: entries.length, lastSequence: head?.sequence ?? null };
  }

  const lifecycle = memoryLifecycle({
    clock,
    committed,
    refs,
    directory,
    erasedAt,
    byIdempotencyKey,
    keyStores: () => (keyStore === undefined ? [] : [keyStore]),
    record: (recorded) => lifecycleRecord(recorded),
  });

  const delivery = memoryDelivery({
    clock,
    tenants: () => [...heads.keys()],
    headOf: (tenantId) => heads.get(tenantId)?.sequence ?? 0,
    record: lifecycleRecord,
    async outbox(recorded) {
      await adapter.insertIntake!(null, [recorded.entry]);
    },
  });

  async function lifecycleRecord(recorded: Recorded): Promise<StoredEntry> {
    const [result] = await adapter.transaction((tx) =>
      adapter.insert(tx, [recorded.entry], { seal: recorded.seal }),
    );

    return result!.entry;
  }

  /** Stores a copy from an outbox as it was, `recordedAt` included. A copy already here is skipped. */
  function forwarded(item: IntakeEntry): boolean {
    const { entry } = item;
    const id = entryKey(entry.tenantId, entry.id);

    if (committed.has(id)) return false;

    const key = entry.index.idempotencyKey;
    const claim = key === null ? null : entryKey(entry.tenantId, key);

    // A repeated idempotency key: the first entry with it is already stored.
    if (claim !== null && byIdempotencyKey.has(claim)) return false;

    const row = stored(entry, new Date(item.recordedAt));

    committed.set(id, row);
    pending.add(id);
    refs.set(id, entry.subjects);

    for (const listed of entry.directory) {
      // A person erased after this entry was written has no key for it: their email must not
      // find them again.
      const erased = erasedAt.get(entryKey(entry.tenantId, listed.subjectId));

      if (erased !== undefined && erased >= item.recordedAt) continue;

      directory.add(`${entry.tenantId}\u0000${listed.emailHmac}\u0000${listed.subjectId}`);
    }

    if (claim !== null) byIdempotencyKey.set(claim, row);

    return true;
  }

  const adapter: MemoryAdapter = {
    capabilities: { transactions: 'interactive', sealing: 'both', maxBatch: null },
    ...delivery,

    async insertIntake(tx, rows) {
      if (!(tx instanceof MemoryTx)) {
        return adapter.transaction((fresh) => adapter.insertIntake!(fresh, rows));
      }

      const at = msIso(clock());

      return rows.map((row) => {
        tx.intake.push({ entry: structuredClone(row), recordedAt: at });

        return { entry: stored(row, new Date(at)), inserted: true };
      });
    },

    async intakeHealth() {
      const oldest = outbox.map((item) => item.recordedAt).sort()[0];

      return {
        pending: outbox.length,
        oldestPendingMs: oldest === undefined ? null : clock().getTime() - Date.parse(oldest),
      };
    },

    async intake(query) {
      return outbox.slice(0, query.limit).map((item) => structuredClone(item));
    },

    async deleteIntake(keys) {
      const gone = new Set(keys.map((k) => entryKey(k.tenantId, k.id)));

      for (let index = outbox.length - 1; index >= 0; index--) {
        const { entry } = outbox[index]!;

        if (gone.has(entryKey(entry.tenantId, entry.id))) outbox.splice(index, 1);
      }
    },

    async forgetKeys(tenantId, gone) {
      const entries = new Set(gone.entryIds);
      const waiting = new Set(
        outbox
          .filter((item) => item.entry.tenantId === tenantId)
          .flatMap((item) => item.entry.subjects.map((ref) => ref.subjectId)),
      );
      const people = new Set(gone.subjectIds.filter((subject) => !waiting.has(subject)));

      keyStore?.deleteWhere(
        tenantId,
        (k) =>
          (k.scope === 'entry' && entries.has(k.owner)) ||
          (k.scope === 'subject' && people.has(k.owner)),
      );
    },

    async destroySubjectKeys(tenantId, subjectId) {
      const waiting = outbox.some(
        (item) =>
          item.entry.tenantId === tenantId &&
          item.entry.subjects.some((ref) => ref.subjectId === subjectId),
      );

      if (waiting) return null;

      return (
        keyStore?.destroyWhere(tenantId, (k) => k.scope === 'subject' && k.owner === subjectId) ??
        []
      );
    },

    async insertForwarded(rows) {
      return rows.filter(forwarded).length;
    },
    placeHold: lifecycle.placeHold,
    releaseHold: lifecycle.releaseHold,
    holds: lifecycle.holds,
    erase: lifecycle.erase,
    redact: lifecycle.redact,
    subjectEntries: lifecycle.subjectEntries,
    planPurge: lifecycle.planPurge,
    purge: lifecycle.purge,
    // The memory adapter cleans up inside purge() itself: nothing is ever left to do here.
    cleanUpPurges: async () => 0,
    purgeRecords: lifecycle.purgeRecords,
    tierCounts: lifecycle.tierCounts,
    uncertifiedErasures: lifecycle.uncertifiedErasures,
    insertCertificate: lifecycle.insertCertificate,
    certificate: lifecycle.certificate,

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
        if (!result.inserted) return result;

        const row = added.find((entry) => entry.id === result.entry.id);

        return row === undefined ? result : { ...result, entry: copy(row) };
      });
    },

    entries: () => [...committed.values()].sort(byPosition).map(copy),

    async getById(tenantId, id) {
      const entry = committed.get(entryKey(tenantId, id));

      return entry === undefined ? null : copy(entry);
    },

    async query(tenantId, query) {
      return page(
        [...committed.values()].filter((entry) => entry.tenantId === tenantId),
        query,
      ).map(copy);
    },

    async count(tenantId, filter) {
      return [...committed.values()].filter(
        (entry) => entry.tenantId === tenantId && matches(entry, filter),
      ).length;
    },

    async actionsSince(since) {
      return [
        ...new Set(
          [...committed.values()]
            .filter((entry) => entry.recordedAt >= since)
            .map((entry) => entry.index.action),
        ),
      ];
    },

    async loggingStartedAt() {
      return startedAt;
    },

    async subjectsByEmail(tenantId, emailHmacs) {
      const found = new Set<string>();

      for (const listed of directory) {
        const [tenant, hmac, subjectId] = listed.split('\u0000') as [string, string, string];

        if (tenant === tenantId && emailHmacs.includes(hmac)) found.add(subjectId);
      }

      return [...found].sort();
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

      for (const entry of [...pending].map((key) => committed.get(key)!).sort(byPosition)) {
        if (!oldest.has(entry.tenantId)) oldest.set(entry.tenantId, entry);
      }

      return [...oldest.keys()].slice(0, sealOptions.limit);
    },

    async now() {
      return msIso(clock());
    },

    async chain(tenantId, chainOptions) {
      return [...chainOf(tenantId).values()]
        .filter((link) => link.sequence >= chainOptions.fromSequence)
        .sort((a, b) => a.sequence - b.sequence)
        .slice(0, chainOptions.limit)
        .map((link) => {
          const entry = committed.get(entryKey(tenantId, link.eventId));

          return { ...link, entry: entry === undefined ? null : copy(entry) };
        });
    },

    async head(tenantId) {
      const head = heads.get(tenantId);

      return head === undefined ? null : { ...head };
    },

    async unsealed(tenantId, unsealedOptions) {
      return pendingOf(tenantId).slice(0, unsealedOptions.limit).map(copy);
    },

    async insertCheckpoint(checkpoint) {
      const list = checkpointsOf(checkpoint.tenantId);

      if (!list.has(checkpoint.sequence)) list.set(checkpoint.sequence, { ...checkpoint });
    },

    async checkpoints(tenantId, range) {
      return sortedCheckpoints(tenantId)
        .filter(
          (checkpoint) =>
            checkpoint.sequence >= range.fromSequence &&
            (range.toSequence === null || checkpoint.sequence <= range.toSequence),
        )
        .slice(0, range.limit)
        .map((checkpoint) => ({ ...checkpoint }));
    },

    async latestCheckpoint(tenantId) {
      const latest = sortedCheckpoints(tenantId).at(-1);

      return latest === undefined ? null : { ...latest };
    },

    async checkpointsDue(due) {
      const now = clock().getTime();
      const waiting: DueTenant[] = [];

      for (const [tenantId, head] of heads) {
        const covered = sortedCheckpoints(tenantId).at(-1)?.sequence ?? 0;
        const first = chainOf(tenantId).get(covered + 1);

        if (head.sequence <= covered || first === undefined) continue;

        if (
          head.sequence - covered >= due.every ||
          now - Date.parse(first.sealedAt) >= due.maxAgeMs
        ) {
          waiting.push({ tenantId, since: first.sealedAt });
        }
      }

      return waiting
        .sort((a, b) => a.since.localeCompare(b.since) || a.tenantId.localeCompare(b.tenantId))
        .slice(0, due.limit)
        .map((tenant) => tenant.tenantId);
    },

    async insertAnchorReceipt(receipt) {
      const key = receiptKey(receipt.anchor, receipt.tenantId, receipt.sequence);

      if (!receipts.has(key)) receipts.set(key, receipt.disagrees);
    },

    async unanchored(anchor, listOptions) {
      return unanchoredOf(anchor)
        .slice(0, listOptions.limit)
        .map((checkpoint) => ({ ...checkpoint }));
    },

    async anchorLag(anchor) {
      const behind = unanchoredOf(anchor);

      const mine = `${anchor}\u0000`;
      let disagrees = 0;

      for (const [key, differs] of receipts) if (differs && key.startsWith(mine)) disagrees += 1;

      return { behind: behind.length, oldestCreatedAt: behind[0]?.createdAt ?? null, disagrees };
    },

    tamper: {
      async setBody(tenantId, id, tampered) {
        const entry = entryOf(tenantId, id);

        entry.body = tampered.body.slice();
        entry.bodyHash = tampered.bodyHash;
      },
      async setColumn(tenantId, id, column) {
        (entryOf(tenantId, id).index as unknown as Record<string, unknown>)[column.name] =
          column.value;
      },
      async deleteEntry(tenantId, id) {
        committed.delete(entryKey(tenantId, id));
        pending.delete(entryKey(tenantId, id));
      },
      async deleteSeal(tenantId, sequence) {
        const link = chainOf(tenantId).get(sequence);

        chainOf(tenantId).delete(sequence);

        const entry =
          link === undefined ? undefined : committed.get(entryKey(tenantId, link.eventId));

        if (entry !== undefined) entry.seal = null;
      },
      async setSeal(tenantId, sequence, seal) {
        const link = chainOf(tenantId).get(sequence);

        if (link === undefined) throw new AuditAdapterError(`No seal ${sequence} in ${tenantId}`);

        Object.assign(link, seal);

        const entry = committed.get(entryKey(tenantId, link.eventId));

        if (entry?.seal != null) Object.assign(entry.seal, seal);
      },
      async setHead(tenantId, head) {
        heads.set(tenantId, { ...head });
      },
      async deleteCheckpoint(tenantId, sequence) {
        checkpointsOf(tenantId).delete(sequence);
      },
      async setCheckpoint(checkpoint) {
        checkpointsOf(checkpoint.tenantId).set(checkpoint.sequence, { ...checkpoint });
      },
      async insertPurgeRecord(record) {
        lifecycle.insertPurgeRecord(record);
      },
    },

    async health() {
      const waiting = [...pending].map((key) => committed.get(key)!);
      const oldest = waiting.sort(byPosition)[0];

      return {
        pending: waiting.length,
        oldestPendingMs:
          oldest === undefined ? null : clock().getTime() - Date.parse(oldest.recordedAt),
        problems: [],
      };
    },

    // One store, shared by every instance on this adapter, as a database's table is; each
    // instance wraps new keys with its own KEK.
    keyStore(kek, readWith = []) {
      keyStore ??= memoryKeyStore(kek, readWith);

      return keyStore.using(kek, readWith) as KeyStore<MemoryTx>;
    },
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
