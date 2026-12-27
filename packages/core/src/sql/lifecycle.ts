import { AuditHoldError, AuditValidationError } from '~/errors.ts';
import type {
  CleanUpRequest,
  EraseRequest,
  EraseResult,
  ErasureCertificate,
  Hold,
  PlaceHoldRequest,
  PurgedKeys,
  PurgePlan,
  PurgePlanRequest,
  PurgeRecord,
  PurgeRequest,
  PurgeResult,
  Recorded,
  RedactRequest,
  RedactResult,
  ReleaseHoldRequest,
  StoredEntry,
  TierCount,
  UncertifiedErasure,
} from '~/adapter.ts';
import { DELIVERY, KEYS, LIFECYCLE, READ } from './dialect.ts';
import { insertEntries } from './insert.ts';
import { base64ToBase64Url, base64UrlToBase64 } from './integrity.ts';
import { filterOn, Where } from './query.ts';
import { toStoredEntry } from './rows.ts';
import type { Ctx, SqlDialect } from './dialect.ts';
import type { Row } from './executor.ts';

/** Runs `fn` in a transaction of the adapter's own. */
export type InTransaction = <T>(fn: (ctx: Ctx) => Promise<T>) => Promise<T>;

function holdOf(row: Row): Hold {
  return {
    tenantId: row.tenant_id!,
    holdId: row.hold_id!,
    subjectId: row.subject_id ?? null,
    filter: row.filter === null || row.filter === undefined ? null : JSON.parse(row.filter),
    reason: row.reason!,
    placedBy: row.placed_by!,
    placedAt: row.placed_at!,
    releasedBy: row.released_by ?? null,
    releasedAt: row.released_at ?? null,
  };
}

/** Takes the tenant's lifecycle lock, until the transaction ends. */
async function lock(ctx: Ctx, tenantId: string): Promise<void> {
  await ctx.run(LIFECYCLE('lock'), [tenantId]);
}

async function activeHolds(ctx: Ctx, tenantId: string): Promise<Hold[]> {
  return (await ctx.run(LIFECYCLE('holds'), [tenantId, 'true'])).map(holdOf);
}

/** The entry is covered by the hold: it mentions the hold's subject, and matches its filter. */
function coverOf(where: Where, ctx: Ctx, hold: Hold): string {
  return where.collect(() => {
    if (hold.subjectId !== null) where.add(mentions(where, ctx, hold.subjectId));

    if (hold.filter !== null) filterOn(where, hold.filter);
  });
}

function mentions(where: Where, ctx: Ctx, subjectId: string): string {
  return ctx.dialect.text(LIFECYCLE('mentions', { subject: where.param(subjectId) }));
}

/** Whether the hold covers any entry `pick` adds conditions for. */
async function covers(ctx: Ctx, hold: Hold, pick: (where: Where) => void): Promise<boolean> {
  const where = new Where(ctx.dialect.filter, hold.tenantId, 1);

  pick(where);
  where.add(coverOf(where, ctx, hold));

  const rows = await ctx.run(LIFECYCLE('covered', { where: where.sql }), where.params);

  return rows.length > 0;
}

async function record(ctx: Ctx, recorded: Recorded): Promise<StoredEntry> {
  const [result] = await insertEntries(ctx, [recorded.entry], recorded.seal);

  return result!.entry;
}

export async function placeHold(inTx: InTransaction, request: PlaceHoldRequest): Promise<Hold> {
  const { hold } = request;

  return inTx(async (ctx) => {
    await lock(ctx, hold.tenantId);

    const [row] = await ctx.run(LIFECYCLE('insert_hold'), [
      hold.tenantId,
      hold.holdId,
      hold.subjectId,
      hold.filter === null ? null : JSON.stringify(hold.filter),
      hold.reason,
      hold.placedBy,
    ]);

    await record(ctx, request);

    return holdOf(row!);
  });
}

export async function releaseHold(
  inTx: InTransaction,
  request: ReleaseHoldRequest,
): Promise<Hold | null> {
  return inTx(async (ctx) => {
    await lock(ctx, request.tenantId);

    const [row] = await ctx.run(LIFECYCLE('release_hold'), [
      request.tenantId,
      request.holdId,
      request.releasedBy,
    ]);

    if (row === undefined) return null;

    await record(ctx, request);

    return holdOf(row);
  });
}

export async function holds(ctx: Ctx, tenantId: string, active: boolean): Promise<Hold[]> {
  return (await ctx.run(LIFECYCLE('holds'), [tenantId, active ? 'true' : 'false'])).map(holdOf);
}

export async function erase(inTx: InTransaction, request: EraseRequest): Promise<EraseResult> {
  const { tenantId, subjectId } = request;

  return inTx(async (ctx) => {
    await lock(ctx, tenantId);

    for (const hold of await activeHolds(ctx, tenantId)) {
      if (
        hold.subjectId === subjectId ||
        (await covers(ctx, hold, (where) => where.add(mentions(where, ctx, subjectId))))
      ) {
        throw new AuditHoldError(
          `Hold ${hold.holdId} covers ${subjectId}: release it before erasing`,
          hold.holdId,
        );
      }
    }

    const [counted] = await ctx.run(LIFECYCLE('count_mentions'), [tenantId, subjectId]);
    const entry = await record(ctx, request);
    const kidsDestroyed = await destroyKeys(ctx, request, {
      query: 'destroy_subject_keys',
      params: [tenantId, subjectId],
    });

    await ctx.run(LIFECYCLE('forget_subject'), [tenantId, subjectId]);

    const entriesAffected = Number(counted!.count);
    const [stored] = await ctx.run(LIFECYCLE('insert_erasure'), [
      tenantId,
      entry.id,
      subjectId,
      request.requestRef,
      JSON.stringify(kidsDestroyed),
      String(entriesAffected),
    ]);

    return {
      entry,
      receipt: {
        tenantId,
        eventId: entry.id,
        subjectId,
        requestRef: request.requestRef,
        kidsDestroyed,
        entriesAffected,
        erasedAt: stored!.erased_at!,
      },
    };
  });
}

export async function redact(inTx: InTransaction, request: RedactRequest): Promise<RedactResult> {
  const { tenantId, entryId } = request;

  return inTx(async (ctx) => {
    await lock(ctx, tenantId);

    const found = await ctx.run(LIFECYCLE('entry_exists'), [tenantId, entryId]);

    if (found.length === 0) throw new AuditValidationError(`No entry ${entryId} in ${tenantId}`);

    for (const hold of await activeHolds(ctx, tenantId)) {
      if (await covers(ctx, hold, (where) => where.add(`e.id = ${where.param(entryId)}`))) {
        throw new AuditHoldError(
          `Hold ${hold.holdId} covers entry ${entryId}: release it before redacting`,
          hold.holdId,
        );
      }
    }

    const entry = await record(ctx, request);
    const kidsDestroyed = await destroyKeys(ctx, request, {
      query: 'destroy_entry_keys',
      params: [tenantId, entryId],
    });

    return { entry, kidsDestroyed };
  });
}

/** The query that destroys the keys in this database, without split storage. */
interface KeysHere {
  query: 'destroy_subject_keys' | 'destroy_entry_keys';
  params: string[];
}

/**
 * Destroys keys with the named query, in this transaction. With split storage the keys are in
 * the app database: the request destroys them there, before this transaction commits.
 */
async function destroyKeys(
  ctx: Ctx,
  request: EraseRequest | RedactRequest,
  here: KeysHere,
): Promise<string[]> {
  if (request.destroyKeys !== undefined) return request.destroyKeys();

  const rows = await ctx.run(LIFECYCLE(here.query), here.params);

  return rows.map((row) => row.kid!);
}

interface SubjectPage {
  tenantId: string;
  subjectId: string;
  after: string | null;
  limit: number;
}

export async function subjectEntries(ctx: Ctx, page: SubjectPage): Promise<StoredEntry[]> {
  const rows = await ctx.run(READ('subject_entries'), [
    page.tenantId,
    String(page.limit),
    page.subjectId,
    page.after,
  ]);

  return rows.map(toStoredEntry);
}

export async function planPurge(ctx: Ctx, request: PurgePlanRequest): Promise<PurgePlan> {
  const active = await activeHolds(ctx, request.tenantId);
  const where = new Where(ctx.dialect.filter, request.tenantId, request.limit);

  where.param(request.tier);
  where.param(request.isDefault ? 'true' : 'false');
  where.param(request.before);

  // A null column makes a condition null, not false: an entry without a target is not covered
  // by `target:x`, and must stay purgeable.
  for (const hold of active) where.add(`not coalesce((${coverOf(where, ctx, hold)}), false)`);

  const runs = await ctx.run(LIFECYCLE('plan_purge', { where: where.sql }), where.params);

  return {
    ranges: runs.map((run) => [Number(run.first), Number(run.last)]),
    count: runs.reduce((sum, run) => sum + Number(run.count), 0),
    holdIds: active.map((hold) => hold.holdId).sort(),
  };
}

async function holdsUnchanged(ctx: Ctx, tenantId: string, holdIds: string[]): Promise<boolean> {
  const active = (await activeHolds(ctx, tenantId)).map((hold) => hold.holdId).sort();

  return active.join('\u0000') === [...holdIds].sort().join('\u0000');
}

export async function purge(inTx: InTransaction, request: PurgeRequest): Promise<PurgeResult> {
  const { record: purgeRecord } = request;
  const { tenantId, purgeId } = purgeRecord;
  const first = await inTx(async (ctx) => {
    await lock(ctx, tenantId);

    if (!(await holdsUnchanged(ctx, tenantId, request.holdIds))) {
      throw new AuditHoldError('The holds changed since the purge was planned: run it again', null);
    }

    // Another purge may have deleted these entries since this one was planned, under the same
    // lock: no record, so the log never lists the same deletion twice.
    const [pending] = await ctx.run(LIFECYCLE('purge_pending'), [
      tenantId,
      JSON.stringify(purgeRecord.ranges),
    ]);

    if (pending!.pending !== 'true') return null;

    await ctx.run(LIFECYCLE('insert_purge'), [
      JSON.stringify({
        tenant_id: tenantId,
        purge_id: purgeId,
        tier: purgeRecord.tier,
        before: purgeRecord.before,
        ranges: purgeRecord.ranges,
        count: purgeRecord.count,
        created_at: purgeRecord.createdAt,
        key_id: purgeRecord.keyId,
        signature: base64UrlToBase64(purgeRecord.signature),
      }),
    ]);

    const entry = await record(ctx, request);

    return { entry, ...(await ctx.dialect.purge(ctx, { tenantId, purgeId })) };
  });

  if (first === null) return { entry: null, deleted: 0, partitionsDropped: 0 };

  // Its own short transaction: dropping a partition locks the whole table while it runs. It
  // always runs, even with nothing to drop: it marks the delete done, which lets cleanup start.
  // A crash before it leaves the record never cleaned up, and its entries for the next purge.
  const dropped = await inTx(async (ctx) => {
    await lock(ctx, tenantId);

    // A hold placed in between may cover these rows: leave them for the next run.
    const unchanged = await holdsUnchanged(ctx, tenantId, request.holdIds);
    const partitions = unchanged ? first.partitions : [];

    return ctx.dialect.dropPurged(ctx, { tenantId, purgeId }, partitions);
  });

  return {
    entry: first.entry,
    deleted: first.deleted + dropped.rows,
    partitionsDropped: dropped.partitions,
  };
}

/**
 * Cleans up after every purge of the tenant not cleaned up yet: one batch per transaction, so
 * the deletes never hold locks for long. Returns how many purge records it finished.
 */
export async function cleanUpPurges(
  inTx: InTransaction,
  request: CleanUpRequest,
  deadlockCode: SqlDialect['deadlockCode'],
): Promise<number> {
  const pending = await inTx((ctx) => ctx.run(LIFECYCLE('unclean_purges'), [request.tenantId]));

  for (const { purge_id: purgeId } of pending) {
    let from: number | null = 0;

    while (from !== null) {
      const start: number = from;

      from = await retryDeadlock(deadlockCode, () =>
        inTx(async (ctx) => {
          // With split storage, no copy from an outbox commits until the app database's keys
          // are deleted: a person it mentions is either in the log already, or still in the
          // outbox when forgetKeys looks.
          if (request.forgetKeys !== undefined) {
            await ctx.run(DELIVERY('forward_lock'), []);
          }

          const batch = await ctx.dialect.purgeCleanup(
            ctx,
            { tenantId: request.tenantId, purgeId: purgeId! },
            { from: start, limit: request.batch },
          );

          if (batch.next !== null && request.forgetKeys !== undefined) {
            await request.forgetKeys({ entryIds: batch.entries, subjectIds: batch.subjects });
          }

          return batch.next;
        }),
      );
    }
  }

  return pending.length;
}

const DEADLOCK_RETRIES = 5;

/**
 * Runs `work` again when the database ends it with a deadlock. The batch locks the keys of many
 * people, and a write that uses two of them in the other order may hold one of them.
 */
async function retryDeadlock<T>(code: string | null, work: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await work();
    } catch (error) {
      if (code === null || attempt >= DEADLOCK_RETRIES || !hasCode(error, code)) throw error;
    }
  }
}

function hasCode(error: unknown, expected: string): boolean {
  let current = error;

  for (let depth = 0; depth < 5 && typeof current === 'object' && current !== null; depth++) {
    const { code, cause } = current as { code?: unknown; cause?: unknown };

    if (code === expected) return true;

    current = cause;
  }

  return false;
}

/** In the app database of split storage, in a transaction: see `KEYS` `forget`. */
export async function forgetKeys(ctx: Ctx, tenantId: string, gone: PurgedKeys): Promise<void> {
  if (gone.entryIds.length === 0 && gone.subjectIds.length === 0) return;

  const claimed = await ctx.run(KEYS('claim_forgotten'), [
    tenantId,
    JSON.stringify(gone.subjectIds),
  ]);

  await ctx.run(KEYS('forget'), [
    tenantId,
    JSON.stringify(gone.entryIds),
    JSON.stringify(claimed.map((row) => row.subject_id)),
  ]);
}

/**
 * In the app database of split storage, in a transaction: see `DatabaseAdapter.destroySubjectKeys`.
 * The keys stay locked until it commits, so no write gives the person an entry after the check.
 */
export async function destroySubjectKeys(
  ctx: Ctx,
  tenantId: string,
  subjectId: string,
): Promise<string[] | null> {
  await ctx.run(KEYS('lock_forgotten'), [tenantId, JSON.stringify([subjectId])]);

  const waiting = await ctx.run(KEYS('outbox_mentions'), [tenantId, subjectId]);

  if (waiting.length > 0) return null;

  const rows = await ctx.run(LIFECYCLE('destroy_subject_keys'), [tenantId, subjectId]);

  return rows.map((row) => row.kid!);
}

export async function purgeRecords(ctx: Ctx, tenantId: string): Promise<PurgeRecord[]> {
  return (await ctx.run(LIFECYCLE('purge_records'), [tenantId])).map((row) => ({
    tenantId: row.tenant_id!,
    purgeId: row.purge_id!,
    tier: row.tier!,
    before: row.before!,
    ranges: JSON.parse(row.ranges!) as Array<[number, number]>,
    count: Number(row.count),
    createdAt: row.created_at!,
    keyId: row.key_id!,
    signature: base64ToBase64Url(row.signature!),
  }));
}

export async function tierCounts(ctx: Ctx, tenantId: string): Promise<TierCount[]> {
  return (await ctx.run(LIFECYCLE('tier_counts'), [tenantId])).map((row) => ({
    tier: row.tier ?? null,
    count: Number(row.count),
    oldest: row.oldest ?? null,
  }));
}

export async function uncertifiedErasures(ctx: Ctx, limit: number): Promise<UncertifiedErasure[]> {
  return (await ctx.run(LIFECYCLE('uncertified'), [String(limit)])).map((row) => ({
    receipt: {
      tenantId: row.tenant_id!,
      eventId: row.event_id!,
      subjectId: row.subject_id!,
      requestRef: row.request_ref ?? null,
      kidsDestroyed: JSON.parse(row.kids!) as string[],
      entriesAffected: Number(row.entries_affected),
      erasedAt: row.erased_at!,
    },
    sequence: Number(row.sequence),
  }));
}

export async function insertCertificate(ctx: Ctx, issued: ErasureCertificate): Promise<void> {
  await ctx.run(LIFECYCLE('insert_certificate'), [
    issued.tenantId,
    issued.eventId,
    issued.payload,
    issued.keyId,
    base64UrlToBase64(issued.signature),
  ]);
}

export async function certificate(
  ctx: Ctx,
  tenantId: string,
  eventId: string,
): Promise<ErasureCertificate | null> {
  const [row] = await ctx.run(LIFECYCLE('certificate'), [tenantId, eventId]);

  if (row === undefined) return null;

  return {
    tenantId: row.tenant_id!,
    eventId: row.event_id!,
    payload: row.payload!,
    keyId: row.key_id!,
    signature: base64ToBase64Url(row.signature!),
  };
}
