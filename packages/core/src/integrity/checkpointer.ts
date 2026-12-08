import type { Checkpoint, DatabaseAdapter } from '~/adapter.ts';
import { sameCheckpoint, signCheckpoint } from './checkpoint.ts';
import type { Anchor } from './anchor.ts';
import type { SigningKey } from './signing.ts';

export interface CheckpointPolicy {
  /** Sign once this many entries are past the last checkpoint. */
  every: number;
  /** Or once the oldest of them has been sealed this long. */
  maxAgeMs: number;
}

export const DEFAULT_CHECKPOINTS: CheckpointPolicy = { every: 1000, maxAgeMs: 5 * 60_000 };

/** The key that signs, and when it signs. */
export interface Signer {
  key: SigningKey;
  policy: CheckpointPolicy;
}

/**
 * Signs the tenant's head when it is due: the head moved past the last checkpoint, and either
 * `every` entries were added or the first of them was sealed `maxAgeMs` ago. So an idle tenant
 * gets no new checkpoint, but its last entries are still covered once the time passes.
 */
export async function checkpointTenant(
  db: DatabaseAdapter<unknown>,
  tenantId: string,
  signer: Signer,
): Promise<Checkpoint | null> {
  const { key, policy } = signer;
  const [head, last, now] = await Promise.all([
    db.head(tenantId),
    db.latestCheckpoint(tenantId),
    db.now(),
  ]);
  const covered = last?.sequence ?? 0;

  if (head === null || head.sequence <= covered) return null;

  if (head.sequence - covered < policy.every) {
    const [first] = await db.chain(tenantId, { fromSequence: covered + 1, limit: 1 });

    if (first !== undefined && Date.parse(now) - Date.parse(first.sealedAt) < policy.maxAgeMs) {
      return null;
    }
  }

  const checkpoint = await signCheckpoint(key, {
    tenantId,
    sequence: head.sequence,
    headHash: head.hash,
    createdAt: now,
  });

  await db.insertCheckpoint(checkpoint);

  return checkpoint;
}

export interface AnchorRun {
  published: number;
  errors: Error[];
}

/**
 * Sends each anchor the checkpoints it has no copy of, oldest first. An anchor that fails
 * stops at that checkpoint and is retried on the next run, so its copies stay in order.
 */
export async function publishToAnchors(
  db: DatabaseAdapter<unknown>,
  anchors: readonly Anchor[],
  limit: number,
): Promise<AnchorRun> {
  const run: AnchorRun = { published: 0, errors: [] };

  await Promise.all(
    anchors.map(async (anchor) => {
      for (const checkpoint of await db.unanchored(anchor.name, { limit })) {
        try {
          const receipt = await publishOnce(anchor, checkpoint);

          await db.insertAnchorReceipt({
            anchor: anchor.name,
            tenantId: checkpoint.tenantId,
            sequence: checkpoint.sequence,
            receipt,
          });
          run.published += 1;
        } catch (error) {
          run.errors.push(
            new Error(
              `Anchor ${anchor.name} failed for ${checkpoint.tenantId} at ${checkpoint.sequence}`,
              { cause: error },
            ),
          );

          return;
        }
      }
    }),
  );

  return run;
}

/**
 * Publishes, or finds the copy already there. A write-once store (an R2 bucket lock) refuses a
 * second write of a copy whose receipt was lost to a crash, or that another sealer sent first.
 */
async function publishOnce(anchor: Anchor, checkpoint: Checkpoint): Promise<string | null> {
  try {
    return await anchor.publish(checkpoint);
  } catch (error) {
    const copy = await anchor.fetch?.(checkpoint.tenantId, checkpoint.sequence).catch(() => null);

    if (copy != null && sameCheckpoint(copy, checkpoint)) return null;

    throw error;
  }
}
