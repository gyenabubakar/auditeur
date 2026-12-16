import type { Checkpoint } from '~/adapter.ts';

/**
 * A place outside the database that keeps a copy of every checkpoint, so whoever controls the
 * database and the signing key still cannot rewrite history that was already sent out.
 */
export interface Anchor {
  /** Names the anchor in receipts and reports. Keep it stable. */
  readonly name: string;
  /** Stores a copy. Throw to retry later. Returns the anchor's id for the copy, if it has one. */
  publish(checkpoint: Checkpoint): Promise<string | null>;
  /** The copy of one checkpoint, or `null` if the anchor has none. Without it, `verify()` cannot check this anchor. */
  fetch?(tenantId: string, sequence: number): Promise<Checkpoint | null>;
  /** Every copy the anchor holds for the tenant, in any order. Lets `verify()` find checkpoints the database lost. */
  list?(tenantId: string): AsyncIterable<Checkpoint>;
}

/** How long each request of a built-in anchor waits for an answer. */
export const ANCHOR_TIMEOUT_MS = 10_000;

/** How long one sealer run sends copies to anchors. The rest waits for the next run. */
export const ANCHOR_RUN_MS = 60_000;
