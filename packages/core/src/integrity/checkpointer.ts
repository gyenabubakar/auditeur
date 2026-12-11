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
 *
 * An anchor that already holds a different copy keeps it: that is what anchors are for. The
 * receipt records the disagreement, health() and verify() report it, and the anchor goes on
 * with the next checkpoint, so later copies are not blocked.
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
          const sent = await publishOnce(anchor, checkpoint);

          await db.insertAnchorReceipt({
            anchor: anchor.name,
            tenantId: checkpoint.tenantId,
            sequence: checkpoint.sequence,
            ...sent,
          });

          if (sent.disagrees) {
            run.errors.push(
              new Error(
                `Anchor ${anchor.name} holds a different checkpoint for ${checkpoint.tenantId} at ${checkpoint.sequence}: the database was restored from an old backup, or changed. Run verify() with anchors: true.`,
              ),
            );
          } else {
            run.published += 1;
          }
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
 * Publishes, unless the anchor already holds a copy: one whose receipt was lost to a crash,
 * one another sealer sent first, or one from before the database was restored. Looking first
 * matters: a write-once store (an R2 bucket lock) refuses the second write, while S3 Object
 * Lock and the file anchor take it and keep the first copy, so the conflict would go unseen.
 */
async function publishOnce(
  anchor: Anchor,
  checkpoint: Checkpoint,
): Promise<{ receipt: string | null; disagrees: boolean }> {
  async function existing(): Promise<Checkpoint | null> {
    return (await anchor.fetch?.(checkpoint.tenantId, checkpoint.sequence)) ?? null;
  }

  // An anchor credential may only write: a failed look means the copy is unknown, so publish.
  let copy = await existing().catch(() => null);

  if (copy === null) {
    try {
      return { receipt: await anchor.publish(checkpoint), disagrees: false };
    } catch (error) {
      // Another sealer may have sent it between the look and the write.
      copy = await existing().catch(() => null);

      if (copy === null) throw error;
    }
  }

  return { receipt: null, disagrees: !sameCheckpoint(copy, checkpoint) };
}
