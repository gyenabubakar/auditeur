import type { ChainHead, Checkpoint, CheckpointRange, DatabaseAdapter } from '~/adapter.ts';
import { checkpointSignatureValid, sameCheckpoint } from './checkpoint.ts';
import { DEFAULT_CHECKPOINTS } from './checkpointer.ts';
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
  policy: CheckpointPolicy;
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
const NO_CONTEXT: VerifyContext = { keys: new Map(), anchors: [], policy: DEFAULT_CHECKPOINTS };

/** Checks one tenant's chain in the database, page by page, never loading it whole. */
export async function verifyChain(
  db: DatabaseAdapter<unknown>,
  options: VerifyOptions,
  context: VerifyContext = NO_CONTEXT,
): Promise<VerifyReport> {
  const head = await db.head(options.tenantId);
  const from = options.from ?? 1;
  const run: Run = {
    db,
    tenantId: options.tenantId,
    from,
    to: Math.min(options.to ?? head?.sequence ?? 0, head?.sequence ?? 0),
    head,
    checkpoints: await allCheckpoints(db, options.tenantId, {
      fromSequence: from,
      toSequence: null,
    }),
    context,
    problems: new Problems(),
    notes: [],
  };

  await checkCheckpoints(run);

  const walker = await walkChain(run, await validPurges(run));

  if (head !== null && run.to === head.sequence && walker.next > run.to) {
    if (walker.lastHash !== head.hash) {
      run.problems.add({ kind: 'head_mismatch', sequence: head.sequence });
    }
  }

  if (context.keys.size > 0) await checkOverdue(run);

  if (options.anchors === true) await checkAnchors(run);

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

/** The tenant's purge records that verify. A record copied from another tenant excuses nothing. */
async function validPurges(run: Run): Promise<PurgedSequences> {
  const records = (await run.db.purgeRecords(run.tenantId)).filter(
    (record) => record.tenantId === run.tenantId,
  );

  if (records.length > 0 && run.context.keys.size === 0) {
    run.notes.push('No public keys were given, so purge records were taken without checking.');
  }

  return new PurgedSequences(await checkPurgeRecords(records, run.context.keys, run.problems));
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
async function checkOverdue(run: Run): Promise<void> {
  const { db, tenantId } = run;
  const covered =
    run.checkpoints.at(-1)?.sequence ?? (await db.latestCheckpoint(tenantId))?.sequence ?? 0;
  const fromSequence = covered + 1;
  const [first] = await db.chain(tenantId, { fromSequence, limit: 1 });

  if (first === undefined) return;

  const { policy } = run.context;
  const tooMany = run.head !== null && run.head.sequence - covered >= 2 * policy.every;
  const tooOld = Date.parse(await db.now()) - Date.parse(first.sealedAt) > 2 * policy.maxAgeMs;

  if (tooMany || tooOld) run.problems.add({ kind: 'checkpoint_overdue', fromSequence });
}

async function checkAnchors(run: Run): Promise<void> {
  if (run.context.anchors.length === 0) {
    run.notes.push('anchors: true, but no anchor is configured.');

    return;
  }

  for (const anchor of run.context.anchors) {
    if (anchor.list !== undefined) await checkListedAnchor(run, anchor);
    else if (anchor.fetch !== undefined) await checkFetchedAnchor(run, anchor);
    else run.notes.push(`Anchor ${anchor.name} cannot be read back, so it was not checked.`);
  }
}

/**
 * Anchors receive checkpoints oldest first, so an anchor's copies are a prefix of the
 * database's: every checkpoint older than the newest copy must have a copy too.
 */
async function checkListedAnchor(run: Run, anchor: Anchor): Promise<void> {
  const ours = new Map(run.checkpoints.map((checkpoint) => [checkpoint.sequence, checkpoint]));
  const copies = new Set<number>();
  let newest = 0;

  for await (const copy of anchor.list!(run.tenantId)) {
    if (copy.tenantId !== run.tenantId || copy.sequence < run.from || copies.has(copy.sequence)) {
      continue;
    }

    copies.add(copy.sequence);
    newest = Math.max(newest, copy.sequence);

    const mine = ours.get(copy.sequence);

    if (mine === undefined) {
      // A copy nobody could have signed proves nothing: only report signed ones.
      const key = run.context.keys.get(copy.keyId);

      if (key === undefined || (await checkpointSignatureValid(key, copy))) {
        run.problems.add({
          kind: 'checkpoint_missing',
          anchor: anchor.name,
          sequence: copy.sequence,
        });
      }
    } else if (!sameCheckpoint(mine, copy)) {
      run.problems.add({ kind: 'anchor_disagrees', anchor: anchor.name, sequence: copy.sequence });
    }
  }

  for (const checkpoint of run.checkpoints) {
    if (checkpoint.sequence < newest && !copies.has(checkpoint.sequence)) {
      run.problems.add({
        kind: 'anchor_missing',
        anchor: anchor.name,
        sequence: checkpoint.sequence,
      });
    }
  }
}

async function checkFetchedAnchor(run: Run, anchor: Anchor): Promise<void> {
  let seenNewer = false;

  for (const checkpoint of [...run.checkpoints].reverse()) {
    const copy = await anchor.fetch!(run.tenantId, checkpoint.sequence);
    const at = { anchor: anchor.name, sequence: checkpoint.sequence };

    if (copy === null) {
      if (seenNewer) run.problems.add({ kind: 'anchor_missing', ...at });

      continue;
    }

    seenNewer = true;

    if (!sameCheckpoint(checkpoint, copy)) run.problems.add({ kind: 'anchor_disagrees', ...at });
  }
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
