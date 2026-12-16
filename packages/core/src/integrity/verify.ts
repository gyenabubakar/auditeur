import type {
  ChainHead,
  Checkpoint,
  CheckpointRange,
  DatabaseAdapter,
  PurgeRecord,
} from '~/adapter.ts';
import { checkAnchors } from './anchor-check.ts';
import {
  ChainWalker,
  checkPurgeRecords,
  checkSignatures,
  Problems,
  PurgedSequences,
} from './walk.ts';
import type { Anchor } from './anchor.ts';
import type { CheckpointPolicy } from './checkpointer.ts';
import type { VerifyingKey } from './signing.ts';
import type { VerifyProblem } from './walk.ts';

export interface VerifyOptions {
  tenantId: string;
  /** The first sequence to check. Defaults to 1. */
  from?: number;
  /** The last sequence to check. Defaults to the tenant's newest seal. */
  to?: number;
  /** Also compare every checkpoint with each anchor's copy. */
  anchors?: boolean;
  /** Report unsealed entries older than this. Defaults to one hour. */
  maxUnsealedMs?: number;
}

export interface VerifyReport {
  /** `true` when no problem was found. Read `notes` too: they say what was not checked. */
  ok: boolean;
  tenantId: string;
  from: number;
  to: number;
  /** Seals checked. */
  checked: number;
  /** Of those, seals whose entry a signed purge record says was deleted on purpose. */
  purged: number;
  /** Checkpoints whose signature was checked. */
  checkpoints: number;
  problems: VerifyProblem[];
  /** `true` when there were more problems than `problems` holds. */
  truncated: boolean;
  /** What could not be checked, and why. */
  notes: string[];
}

export interface VerifyContext {
  keys: ReadonlyMap<string, VerifyingKey>;
  anchors: readonly Anchor[];
  /**
   * The sealer's checkpoint policy. `null` when the verifier does not know it: how late a
   * checkpoint is cannot be judged then, so `checkpoint_overdue` is not checked.
   */
  policy: CheckpointPolicy | null;
}

/** One verify run: what it checks against, and what it found so far. */
interface Run {
  db: DatabaseAdapter<unknown>;
  tenantId: string;
  from: number;
  to: number;
  head: ChainHead | null;
  checkpoints: Checkpoint[];
  context: VerifyContext;
  problems: Problems;
  notes: string[];
}

const PAGE = 1000;
const DEFAULT_MAX_UNSEALED_MS = 60 * 60_000;
const NO_CONTEXT: VerifyContext = { keys: new Map(), anchors: [], policy: null };

/** Checks one tenant's chain in the database, page by page, never loading it whole. */
export async function verifyChain(
  db: DatabaseAdapter<unknown>,
  options: VerifyOptions,
  context: VerifyContext = NO_CONTEXT,
): Promise<VerifyReport> {
  const from = options.from ?? 1;
  const checkpoints = await allCheckpoints(db, options.tenantId, {
    fromSequence: from,
    toSequence: null,
  });
  // The head is read after the checkpoints: one signed in between is then never past the head.
  const head = await db.head(options.tenantId);
  const run: Run = {
    db,
    tenantId: options.tenantId,
    from,
    to: Math.min(options.to ?? head?.sequence ?? 0, head?.sequence ?? 0),
    head,
    checkpoints,
    context,
    problems: new Problems(),
    notes: [],
  };

  await checkCheckpoints(run);

  const seen = new Set<string>();
  const purges = await readPurges(run, seen);
  const walker = await walkChain(run, new PurgedSequences(purges));

  // A purge that committed during the walk is not in `purges`: read the records again.
  if (walker.unexplained.length > 0) {
    purges.push(...(await readPurges(run, seen)));
    walker.settle(new PurgedSequences(purges));
  }

  if (head !== null && run.to === head.sequence && walker.next > run.to) {
    if (walker.lastHash !== head.hash) {
      run.problems.add({ kind: 'head_mismatch', sequence: head.sequence });
    }
  }

  if (context.keys.size > 0) {
    if (context.policy === null) {
      run.notes.push(
        "The checkpoint policy was not given, so overdue checkpoints were not checked. Pass the sealer's `checkpoints` option.",
      );
    } else {
      await checkOverdue(run, context.policy);
    }
  }

  if (options.anchors === true) await compareWithAnchors(run);

  await checkUnsealed(run, options.maxUnsealedMs ?? DEFAULT_MAX_UNSEALED_MS);

  return {
    ok: run.problems.list.length === 0,
    tenantId: run.tenantId,
    from,
    to: run.to,
    checked: walker.checked,
    purged: walker.purged,
    checkpoints: context.keys.size === 0 ? 0 : run.checkpoints.length,
    problems: run.problems.list,
    truncated: run.problems.truncated,
    notes: run.notes,
  };
}

/** Signatures, and checkpoints past the head: seals cut off the end of the chain. */
async function checkCheckpoints(run: Run): Promise<void> {
  if (run.context.keys.size === 0 && run.checkpoints.length > 0) {
    run.notes.push('No public keys were given, so checkpoint signatures were not checked.');
  } else {
    await checkSignatures(run.checkpoints, run.context.keys, run.problems);
  }

  for (const checkpoint of run.checkpoints) {
    if (checkpoint.sequence > (run.head?.sequence ?? 0)) {
      run.problems.add({ kind: 'chain_truncated', sequence: checkpoint.sequence });
    }
  }
}

/**
 * The tenant's purge records that verify, leaving out the ones in `seen`, which are then added
 * to it. A record copied from another tenant excuses nothing.
 */
async function readPurges(run: Run, seen: Set<string>): Promise<PurgeRecord[]> {
  const records = (await run.db.purgeRecords(run.tenantId)).filter(
    (record) => record.tenantId === run.tenantId && !seen.has(record.purgeId),
  );

  if (records.length > 0 && run.context.keys.size === 0 && seen.size === 0) {
    run.notes.push('No public keys were given, so purge records were taken without checking.');
  }

  for (const record of records) seen.add(record.purgeId);

  return checkPurgeRecords(records, run.context.keys, run.problems);
}

async function walkChain(run: Run, purged: PurgedSequences): Promise<ChainWalker> {
  const { db, tenantId, from, to } = run;
  const [before] = from > 1 ? await db.chain(tenantId, { fromSequence: from - 1, limit: 1 }) : [];
  const walker = new ChainWalker({
    tenantId,
    from,
    startHash: before?.sequence === from - 1 ? before.hash : undefined,
    checkpoints: new Map(run.checkpoints.map((checkpoint) => [checkpoint.sequence, checkpoint])),
    purged,
    deferMissing: true,
    problems: run.problems,
  });
  let reading = from <= to ? db.chain(tenantId, { fromSequence: from, limit: PAGE }) : null;

  while (reading !== null) {
    const page = await reading;
    const inRange = page.filter((link) => link.sequence <= to);
    // A page can hold more rows than seals, when an entry is stored twice.
    const more = page.length >= PAGE && inRange.length === page.length;

    // The next page is read while this one is checked.
    if (more) {
      reading = db.chain(tenantId, { fromSequence: page.at(-1)!.sequence + 1, limit: PAGE });
    } else {
      reading = null;
    }

    await walker.walkAll(inRange, true);
  }

  walker.finish(to);

  return walker;
}

/** Every checkpoint in the range, page by page. */
export async function allCheckpoints(
  db: DatabaseAdapter<unknown>,
  tenantId: string,
  range: Omit<CheckpointRange, 'limit'>,
): Promise<Checkpoint[]> {
  const all: Checkpoint[] = [];
  let next = range.fromSequence;

  for (;;) {
    const page = await db.checkpoints(tenantId, { ...range, fromSequence: next, limit: PAGE });

    all.push(...page);

    if (page.length < PAGE) return all;

    next = page.at(-1)!.sequence + 1;
  }
}

/** The tail past the last checkpoint should be signed within twice the policy's limits. */
async function checkOverdue(run: Run, policy: CheckpointPolicy): Promise<void> {
  const { db, tenantId } = run;
  const covered =
    run.checkpoints.at(-1)?.sequence ?? (await db.latestCheckpoint(tenantId))?.sequence ?? 0;
  const fromSequence = covered + 1;
  const [first] = await db.chain(tenantId, { fromSequence, limit: 1 });

  if (first === undefined) return;

  const tooMany = run.head !== null && run.head.sequence - covered >= 2 * policy.every;
  const tooOld = Date.parse(await db.now()) - Date.parse(first.sealedAt) > 2 * policy.maxAgeMs;

  if (tooMany || tooOld) run.problems.add({ kind: 'checkpoint_overdue', fromSequence });
}

async function compareWithAnchors(run: Run): Promise<void> {
  if (run.context.anchors.length === 0) {
    run.notes.push('anchors: true, but no anchor is configured.');

    return;
  }

  await checkAnchors(
    {
      tenantId: run.tenantId,
      from: run.from,
      to: null,
      checkpoints: run.checkpoints,
      keys: run.context.keys,
      problems: run.problems,
      notes: run.notes,
    },
    run.context.anchors,
  );
}

async function checkUnsealed(run: Run, maxUnsealedMs: number): Promise<void> {
  const [unsealed, now] = await Promise.all([
    run.db.unsealed(run.tenantId, { limit: 100 }),
    run.db.now(),
  ]);

  for (const entry of unsealed) {
    const ageMs = Date.parse(now) - Date.parse(entry.recordedAt);

    if (ageMs > maxUnsealedMs) {
      run.problems.add({ kind: 'unsealed_too_old', eventId: entry.id, ageMs });
    }
  }
}
