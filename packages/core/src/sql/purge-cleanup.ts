import { HEALTH, KEYS, LIFECYCLE } from './dialect.ts';
import type { CleanUpBatch, CleanUpPage, Ctx, PurgedPartition, PurgeRef } from './dialect.ts';

type Range = [number, number];

/** The first `limit` sequences of the ranges, from `from` on. */
function takeRanges(ranges: readonly Range[], page: CleanUpPage): Range[] {
  const taken: Range[] = [];
  let left = page.limit;

  for (const [first, last] of ranges) {
    if (left === 0) break;

    if (last < page.from) continue;

    const start = Math.max(first, page.from);
    const end = Math.min(last, start + left - 1);

    taken.push([start, end]);
    left -= end - start + 1;
  }

  return taken;
}

/**
 * One batch of what a purge record's entries left behind: their subject references,
 * idempotency keys and own keys, then the keys and directory rows of people no remaining entry
 * mentions. An entry the record lists that is still there keeps everything. In the log database
 * of split storage the keys are in the app database, so the caller deletes them there. For
 * databases without functions of their own.
 */
export async function purgeCleanup(
  ctx: Ctx,
  ref: PurgeRef,
  page: CleanUpPage,
): Promise<CleanUpBatch> {
  const { tenantId, purgeId } = ref;
  const done = await ctx.run(LIFECYCLE('step_done'), [tenantId, purgeId, 'deleted']);

  if (done.length === 0) {
    throw new Error(`auditeur: purge ${purgeId} is not done deleting: clean it up after`);
  }

  const [record] = await ctx.run(LIFECYCLE('purge_ranges'), [tenantId, purgeId]);
  const ranges = takeRanges(JSON.parse(record!.ranges!) as Range[], page);
  const last = ranges.at(-1);

  if (last === undefined) {
    await ctx.run(LIFECYCLE('purge_step'), [tenantId, purgeId, 'cleaned']);

    return { next: null, entries: [], subjects: [] };
  }

  const next = last[1] + 1;
  const gone = await ctx.run(LIFECYCLE('gone_entries'), [tenantId, JSON.stringify(ranges)]);
  const entries = gone.map((row) => row.event_id!);

  if (entries.length === 0) return { next, entries: [], subjects: [] };

  const entriesJson = JSON.stringify(entries);
  const mentioned = await ctx.run(LIFECYCLE('mentioned_in'), [tenantId, entriesJson]);
  let subjects = mentioned.map((row) => row.subject_id!);

  await ctx.run(LIFECYCLE('forget_refs'), [tenantId, entriesJson]);

  const [storage] = await ctx.run(HEALTH('storage'), []);
  const keysHere = storage?.value !== 'log';

  // A write that already read one of these people's keys may be about to give them an entry.
  // The keys claimed here can only gain entries after this transaction, so the check below sees
  // every entry: a key a write is using is never deleted.
  if (keysHere) {
    const claimed = await ctx.run(KEYS('claim_forgotten'), [tenantId, JSON.stringify(subjects)]);

    subjects = claimed.map((row) => row.subject_id!);
  }

  const still = await ctx.run(LIFECYCLE('still_mentioned'), [tenantId, JSON.stringify(subjects)]);
  const kept = new Set(still.map((row) => row.subject_id));

  subjects = subjects.filter((subject) => !kept.has(subject));

  const subjectsJson = JSON.stringify(subjects);

  if (keysHere) {
    await ctx.run(KEYS('forget_entries'), [tenantId, entriesJson]);
    await ctx.run(KEYS('forget_subjects'), [tenantId, subjectsJson]);
  }

  await ctx.run(LIFECYCLE('forget_directory'), [tenantId, subjectsJson]);

  return { next, entries, subjects };
}

/** Deletes the entries the record lists, for databases without partitions. */
export async function purgeListed(
  ctx: Ctx,
  ref: PurgeRef,
): Promise<{ deleted: number; partitions: PurgedPartition[] }> {
  const [row] = await ctx.run(LIFECYCLE('run_purge'), [ref.tenantId, ref.purgeId]);

  return { deleted: Number(row?.affected ?? 0), partitions: [] };
}

/** Marks the record's delete step done, for databases without partitions to drop. */
export async function markPurged(
  ctx: Ctx,
  ref: PurgeRef,
): Promise<{ rows: number; partitions: number }> {
  await ctx.run(LIFECYCLE('purge_step'), [ref.tenantId, ref.purgeId, 'deleted']);

  return { rows: 0, partitions: 0 };
}
