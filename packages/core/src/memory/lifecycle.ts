import { AuditHoldError, AuditValidationError } from '~/errors.ts';
import type {
  DatabaseAdapter,
  EraseRequest,
  ErasureCertificate,
  ErasureReceipt,
  Hold,
  PurgeRecord,
  Recorded,
  RedactRequest,
  StoredEntry,
  SubjectRef,
  TierCount,
  UncertifiedErasure,
} from '~/adapter.ts';
import { matches } from './query.ts';
import type { MemoryKeyStore } from './key-store.ts';

/** What the lifecycle methods need of the memory adapter's state. */
export interface MemoryState {
  clock(): Date;
  /** Committed entries of every tenant, by `tenant \0 id`. */
  committed: Map<string, StoredEntry>;
  /** The subjects each committed entry mentions, by `tenant \0 id`. */
  refs: Map<string, readonly SubjectRef[]>;
  /** `tenant \0 email HMAC \0 subject`. */
  directory: Set<string>;
  /** When each person was last erased, by `tenant \0 subject`. */
  erasedAt: Map<string, string>;
  /** Idempotency keys, by `tenant \0 key`. */
  byIdempotencyKey: Map<string, StoredEntry>;
  keyStores(): MemoryKeyStore[];
  /** Inserts the entry in a transaction of its own. */
  record(recorded: Recorded): Promise<StoredEntry>;
}

type Lifecycle = Pick<
  DatabaseAdapter,
  | 'placeHold'
  | 'releaseHold'
  | 'holds'
  | 'erase'
  | 'redact'
  | 'subjectEntries'
  | 'planPurge'
  | 'purge'
  | 'purgeRecords'
  | 'tierCounts'
  | 'uncertifiedErasures'
  | 'insertCertificate'
  | 'certificate'
>;

export interface MemoryLifecycle extends Lifecycle {
  /** Stores a purge record as given, for the tamper tests. */
  insertPurgeRecord(record: PurgeRecord): void;
}

/** Holds, erasure, redaction and purge on the memory adapter's state. */
export function memoryLifecycle(state: MemoryState): MemoryLifecycle {
  const holds = new Map<string, Hold>();
  const purges = new Map<string, PurgeRecord>();
  const certificates = new Map<string, ErasureCertificate>();
  const erasures = new Map<string, ErasureReceipt>();
  // Each tenant's lifecycle lock, as the Postgres adapter's advisory lock.
  const locks = new Map<string, Promise<unknown>>();

  function serial<T>(tenantId: string, fn: () => Promise<T>): Promise<T> {
    const run = (locks.get(tenantId) ?? Promise.resolve()).then(fn, fn);

    locks.set(
      tenantId,
      run.catch(() => undefined),
    );

    return run;
  }

  /** The keys `pick` finds in this adapter, unless the request destroys them elsewhere. */
  async function destroyKeys(
    request: EraseRequest | RedactRequest,
    pick: Parameters<MemoryKeyStore['destroyWhere']>[1],
  ): Promise<string[]> {
    if (request.destroyKeys !== undefined) return request.destroyKeys();

    return state.keyStores().flatMap((store) => store.destroyWhere(request.tenantId, pick));
  }

  function entriesOf(tenantId: string): StoredEntry[] {
    return [...state.committed.values()].filter((entry) => entry.tenantId === tenantId);
  }

  function refsOf(entry: StoredEntry): readonly SubjectRef[] {
    return state.refs.get(key(entry.tenantId, entry.id)) ?? [];
  }

  function mentions(entry: StoredEntry, subjectId: string): boolean {
    return refsOf(entry).some((ref) => ref.subjectId === subjectId);
  }

  function covers(hold: Hold, entry: StoredEntry): boolean {
    return (
      (hold.subjectId === null || mentions(entry, hold.subjectId)) &&
      (hold.filter === null || matches(entry, hold.filter))
    );
  }

  function activeHolds(tenantId: string): Hold[] {
    return [...holds.values()].filter(
      (hold) => hold.tenantId === tenantId && hold.releasedAt === null,
    );
  }

  function now(): string {
    return state.clock().toISOString();
  }

  return {
    placeHold: (request) =>
      serial(request.hold.tenantId, async () => {
        if (holds.has(key(request.hold.tenantId, request.hold.holdId))) {
          throw new AuditValidationError(`Hold ${request.hold.holdId} already exists`);
        }

        await state.record(request);

        const hold: Hold = { ...request.hold, placedAt: now(), releasedBy: null, releasedAt: null };

        holds.set(key(hold.tenantId, hold.holdId), hold);

        return { ...hold };
      }),

    releaseHold: (request) =>
      serial(request.tenantId, async () => {
        const hold = holds.get(key(request.tenantId, request.holdId));

        if (hold === undefined || hold.releasedAt !== null) return null;

        await state.record(request);
        hold.releasedBy = request.releasedBy;
        hold.releasedAt = now();

        return { ...hold };
      }),

    async holds(tenantId, options) {
      return [...holds.values()]
        .filter(
          (hold) => hold.tenantId === tenantId && (!options.active || hold.releasedAt === null),
        )
        .sort((a, b) => a.placedAt.localeCompare(b.placedAt) || a.holdId.localeCompare(b.holdId))
        .map((hold) => ({ ...hold }));
    },

    erase: (request) =>
      serial(request.tenantId, async () => {
        const about = entriesOf(request.tenantId).filter((entry) =>
          mentions(entry, request.subjectId),
        );

        for (const hold of activeHolds(request.tenantId)) {
          if (hold.subjectId === request.subjectId || about.some((entry) => covers(hold, entry))) {
            throw new AuditHoldError(
              `Hold ${hold.holdId} covers ${request.subjectId}: release it before erasing`,
              hold.holdId,
            );
          }
        }

        // Before the entry is stored: when it throws, nothing is left of the erasure.
        const kidsDestroyed = await destroyKeys(
          request,
          (k) => k.scope === 'subject' && k.owner === request.subjectId,
        );
        const entry = await state.record(request);

        for (const listed of state.directory) {
          const [tenant, , subject] = listed.split('\u0000');

          if (tenant === request.tenantId && subject === request.subjectId) {
            state.directory.delete(listed);
          }
        }

        const receipt: ErasureReceipt = {
          tenantId: request.tenantId,
          eventId: entry.id,
          subjectId: request.subjectId,
          requestRef: request.requestRef,
          kidsDestroyed,
          entriesAffected: about.length,
          erasedAt: entry.recordedAt,
        };

        erasures.set(key(receipt.tenantId, receipt.eventId), receipt);
        state.erasedAt.set(key(receipt.tenantId, receipt.subjectId), receipt.erasedAt);

        return { entry, receipt: structuredClone(receipt) };
      }),

    redact: (request) =>
      serial(request.tenantId, async () => {
        const target = state.committed.get(key(request.tenantId, request.entryId));

        if (target === undefined) {
          throw new AuditValidationError(`No entry ${request.entryId} in ${request.tenantId}`);
        }

        for (const hold of activeHolds(request.tenantId)) {
          if (covers(hold, target)) {
            throw new AuditHoldError(
              `Hold ${hold.holdId} covers entry ${request.entryId}: release it before redacting`,
              hold.holdId,
            );
          }
        }

        const entry = await state.record(request);
        const kidsDestroyed = await destroyKeys(
          request,
          (k) => k.scope === 'entry' && k.owner === request.entryId,
        );

        return { entry, kidsDestroyed };
      }),

    async subjectEntries(tenantId, subjectId, options) {
      const about = entriesOf(tenantId)
        .filter((entry) => mentions(entry, subjectId))
        .sort(byPosition);
      const start =
        options.after === null ? 0 : about.findIndex((entry) => entry.id === options.after) + 1;

      return about.slice(start, start + options.limit).map(copyOf);
    },

    async planPurge(request) {
      const active = activeHolds(request.tenantId);
      const sequences = entriesOf(request.tenantId)
        .filter(
          (entry) =>
            entry.seal !== null &&
            (entry.index.tier === request.tier ||
              (request.isDefault && entry.index.tier === null)) &&
            (entry.index.occurredAt ?? entry.recordedAt) < request.before &&
            !active.some((hold) => covers(hold, entry)),
        )
        .map((entry) => entry.seal!.sequence)
        .sort((a, b) => a - b)
        .slice(0, request.limit);

      return {
        ranges: toRanges(sequences),
        count: sequences.length,
        holdIds: active.map((hold) => hold.holdId).sort(),
      };
    },

    purge: (request) =>
      serial(request.record.tenantId, async () => {
        const { record } = request;
        const active = activeHolds(record.tenantId)
          .map((hold) => hold.holdId)
          .sort();

        if (active.join('\u0000') !== [...request.holdIds].sort().join('\u0000')) {
          throw new AuditHoldError(
            'The holds changed since the purge was planned: run it again',
            null,
          );
        }

        if (purges.has(key(record.tenantId, record.purgeId))) {
          throw new AuditValidationError(`Purge ${record.purgeId} already exists`);
        }

        const gone = entriesOf(record.tenantId).filter(
          (stored) => stored.seal !== null && inRanges(stored.seal.sequence, record.ranges),
        );

        if (gone.length === 0) return { entry: null, deleted: 0, partitionsDropped: 0 };

        const entry = await state.record(request);
        const subjects = new Set<string>();

        purges.set(key(record.tenantId, record.purgeId), { ...record });

        for (const stored of gone) {
          for (const ref of refsOf(stored)) subjects.add(ref.subjectId);

          state.committed.delete(key(stored.tenantId, stored.id));
          state.refs.delete(key(stored.tenantId, stored.id));

          if (stored.index.idempotencyKey !== null) {
            state.byIdempotencyKey.delete(key(stored.tenantId, stored.index.idempotencyKey));
          }
        }

        const goneIds = new Set(gone.map((stored) => stored.id));
        const unused = [...subjects].filter(
          (subject) => !entriesOf(record.tenantId).some((stored) => mentions(stored, subject)),
        );

        await request.forgetKeys?.({ entryIds: [...goneIds], subjectIds: unused });

        for (const store of state.keyStores()) {
          store.deleteWhere(
            record.tenantId,
            (k) =>
              (k.scope === 'entry' && goneIds.has(k.owner)) ||
              (k.scope === 'subject' && unused.includes(k.owner)),
          );
        }

        for (const listed of state.directory) {
          const [tenant, , subject] = listed.split('\u0000');

          if (tenant === record.tenantId && unused.includes(subject!)) {
            state.directory.delete(listed);
          }
        }

        return { entry, deleted: gone.length, partitionsDropped: 0 };
      }),

    async purgeRecords(tenantId) {
      return [...purges.values()]
        .filter((record) => record.tenantId === tenantId)
        .sort(
          (a, b) => a.createdAt.localeCompare(b.createdAt) || a.purgeId.localeCompare(b.purgeId),
        )
        .map((record) => structuredClone(record));
    },

    async tierCounts(tenantId) {
      const counts = new Map<string | null, TierCount>();

      for (const entry of entriesOf(tenantId)) {
        const time = entry.index.occurredAt ?? entry.recordedAt;
        const count = counts.get(entry.index.tier) ?? {
          tier: entry.index.tier,
          count: 0,
          oldest: null,
        };

        count.count += 1;
        if (count.oldest === null || time < count.oldest) count.oldest = time;
        counts.set(entry.index.tier, count);
      }

      return [...counts.values()].sort((a, b) => (a.tier ?? '').localeCompare(b.tier ?? ''));
    },

    async uncertifiedErasures(options) {
      const waiting: UncertifiedErasure[] = [];

      for (const [id, receipt] of erasures) {
        const sequence = state.committed.get(id)?.seal?.sequence;

        if (sequence !== undefined && !certificates.has(id)) {
          waiting.push({ receipt: structuredClone(receipt), sequence });
        }
      }

      return waiting
        .sort((a, b) => a.receipt.erasedAt.localeCompare(b.receipt.erasedAt))
        .slice(0, options.limit);
    },

    async insertCertificate(certificate) {
      const id = key(certificate.tenantId, certificate.eventId);

      if (!certificates.has(id)) certificates.set(id, { ...certificate });
    },

    async certificate(tenantId, eventId) {
      const found = certificates.get(key(tenantId, eventId));

      return found === undefined ? null : { ...found };
    },

    insertPurgeRecord(record) {
      purges.set(key(record.tenantId, record.purgeId), structuredClone(record));
    },
  };
}

/** Sorted sequences as `[first, last]` runs. */
function toRanges(sequences: readonly number[]): Array<[number, number]> {
  const ranges: Array<[number, number]> = [];

  for (const sequence of sequences) {
    const last = ranges.at(-1);

    if (last !== undefined && last[1] + 1 === sequence) last[1] = sequence;
    else ranges.push([sequence, sequence]);
  }

  return ranges;
}

function inRanges(sequence: number, ranges: readonly (readonly [number, number])[]): boolean {
  return ranges.some((range) => sequence >= range[0] && sequence <= range[1]);
}

function key(tenantId: string, id: string): string {
  return `${tenantId}\u0000${id}`;
}

function byPosition(a: StoredEntry, b: StoredEntry): number {
  if (a.recordedAt !== b.recordedAt) return a.recordedAt < b.recordedAt ? -1 : 1;

  if (a.id === b.id) return 0;

  return a.id < b.id ? -1 : 1;
}

function copyOf(entry: StoredEntry): StoredEntry {
  return {
    ...entry,
    body: entry.body.slice(),
    index: structuredClone(entry.index),
    seal: entry.seal === null ? null : { ...entry.seal },
  };
}
