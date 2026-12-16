import type { Checkpoint, DatabaseAdapter } from '~/adapter.ts';
import { ANCHOR_RUN_MS, ANCHOR_TIMEOUT_MS } from './anchor.ts';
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
  /** `true` when an anchor may have more copies to send right away. */
  more: boolean;
}

export interface PublishOptions {
  /** The most checkpoints to send to each anchor. */
  limit: number;
  /** Ends the run early. */
  signal?: AbortSignal;
}

/**
 * Sends each anchor the checkpoints it has no copy of, oldest first. An anchor that fails
 * stops at that checkpoint and is retried on the next run, so its copies stay in order.
 *
 * An anchor that already holds a different copy keeps it: that is what anchors are for. The
 * receipt records the disagreement, health() and verify() report it, and the anchor goes on
 * with the next checkpoint, so later copies are not blocked.
 *
 * A slow anchor cannot hold the caller for long: each request has a time limit, and a run stops
 * sending after a time and leaves the rest to the next run. `signal` ends the run early.
 */
export async function publishToAnchors(
  db: DatabaseAdapter<unknown>,
  anchors: readonly Anchor[],
  options: PublishOptions,
): Promise<AnchorRun> {
  const { limit, signal } = options;
  const run: AnchorRun = { published: 0, errors: [], more: false };
  const deadline = Date.now() + ANCHOR_RUN_MS;

  await Promise.all(
    anchors.map(async (anchor) => {
      const batch = await db.unanchored(anchor.name, { limit });

      for (const [index, checkpoint] of batch.entries()) {
        if (signal?.aborted === true) return;

        if (Date.now() > deadline) {
          run.more = true;

          return;
        }

        try {
          const sent = await withTimeout(publishOnce(anchor, checkpoint), signal);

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

          if (index === batch.length - 1 && batch.length === limit) run.more = true;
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

const REQUEST_LIMIT_MS = ANCHOR_TIMEOUT_MS * 3;

/** Waits for `work`, but not past the time limit, and not past `signal`. Covers custom anchors too. */
function withTimeout<T>(work: Promise<T>, signal?: AbortSignal): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onAbort: (() => void) | undefined;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`The anchor did not answer in ${REQUEST_LIMIT_MS} ms`)),
      REQUEST_LIMIT_MS,
    );
    onAbort = () => reject(new Error('The sealer was stopped'));
    signal?.addEventListener('abort', onAbort, { once: true });
  });

  return Promise.race([work, limit]).finally(() => {
    clearTimeout(timer);

    if (onAbort !== undefined) signal?.removeEventListener('abort', onAbort);
  });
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
