import type { Checkpoint } from '~/adapter.ts';
import { checkpointSignatureValid, sameCheckpoint } from './checkpoint.ts';
import type { Anchor } from './anchor.ts';
import type { VerifyingKey } from './signing.ts';
import type { Problems } from './walk.ts';

/** The checkpoints to compare with the anchors' copies, and where to report what differs. */
export interface AnchorScope {
  tenantId: string;
  /** Copies before it are not compared. */
  from: number;
  /** Copies past it are not compared, as a bundle ends there. `null`: no end. */
  to: number | null;
  /** Every checkpoint from `from` to `to`, in sequence order. */
  checkpoints: readonly Checkpoint[];
  /** Keys that tell a real copy from a made-up one. */
  keys: ReadonlyMap<string, VerifyingKey>;
  problems: Problems;
  notes: string[];
}

/**
 * Compares the checkpoints with each anchor's copies. Returns, for each anchor that could be
 * read, the sequences it holds a copy of.
 */
export async function checkAnchors(
  scope: AnchorScope,
  anchors: readonly Anchor[],
): Promise<Map<string, Set<number>>> {
  const found = new Map<string, Set<number>>();

  for (const anchor of anchors) {
    try {
      const copies = await checkOne(scope, anchor);

      if (copies !== null) found.set(anchor.name, copies);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);

      scope.notes.push(
        `Anchor ${anchor.name} could not be read (${reason}), so it was not checked.`,
      );
    }
  }

  return found;
}

async function checkOne(scope: AnchorScope, anchor: Anchor): Promise<Set<number> | null> {
  if (anchor.list !== undefined) return checkListed(scope, anchor);

  if (anchor.fetch !== undefined) return checkFetched(scope, anchor);

  scope.notes.push(`Anchor ${anchor.name} cannot be read back, so it was not checked.`);

  return null;
}

/**
 * Anchors receive checkpoints oldest first, so an anchor's copies are a prefix of the
 * checkpoints: every checkpoint older than the newest copy must have a copy too.
 */
async function checkListed(scope: AnchorScope, anchor: Anchor): Promise<Set<number>> {
  const ours = new Map(scope.checkpoints.map((checkpoint) => [checkpoint.sequence, checkpoint]));
  const copies = new Set<number>();
  let newest = 0;

  for await (const copy of anchor.list!(scope.tenantId)) {
    if (copy.tenantId !== scope.tenantId || copy.sequence < scope.from) continue;

    newest = Math.max(newest, copy.sequence);

    if ((scope.to !== null && copy.sequence > scope.to) || copies.has(copy.sequence)) continue;

    copies.add(copy.sequence);

    const mine = ours.get(copy.sequence);

    if (mine === undefined) {
      // A copy nobody could have signed proves nothing: only report signed ones.
      const key = scope.keys.get(copy.keyId);

      if (key === undefined || (await checkpointSignatureValid(key, copy))) {
        scope.problems.add({
          kind: 'checkpoint_missing',
          anchor: anchor.name,
          sequence: copy.sequence,
        });
      }
    } else if (!sameCheckpoint(mine, copy)) {
      scope.problems.add({
        kind: 'anchor_disagrees',
        anchor: anchor.name,
        sequence: copy.sequence,
      });
    }
  }

  for (const checkpoint of scope.checkpoints) {
    if (checkpoint.sequence < newest && !copies.has(checkpoint.sequence)) {
      scope.problems.add({
        kind: 'anchor_missing',
        anchor: anchor.name,
        sequence: checkpoint.sequence,
      });
    }
  }

  return copies;
}

async function checkFetched(scope: AnchorScope, anchor: Anchor): Promise<Set<number>> {
  const copies = new Set<number>();

  for (const checkpoint of [...scope.checkpoints].reverse()) {
    const copy = await anchor.fetch!(scope.tenantId, checkpoint.sequence);
    const at = { anchor: anchor.name, sequence: checkpoint.sequence };

    if (copy === null) {
      if (copies.size > 0) scope.problems.add({ kind: 'anchor_missing', ...at });

      continue;
    }

    copies.add(checkpoint.sequence);

    if (!sameCheckpoint(checkpoint, copy)) scope.problems.add({ kind: 'anchor_disagrees', ...at });
  }

  return copies;
}
