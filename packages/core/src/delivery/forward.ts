import type { DatabaseAdapter } from '~/adapter.ts';

export interface ForwardDeps {
  /** Holds the outbox. */
  intake: DatabaseAdapter<unknown>;
  /** Where entries finally live. */
  remote: DatabaseAdapter<unknown>;
}

export interface ForwardOptions {
  /** The most entries copied in this run. Defaults to 1000. */
  limit?: number;
}

export interface ForwardRun {
  /** Entries copied, new to the remote store. */
  forwarded: number;
  /** `true` when the outbox may hold more right away. */
  more: boolean;
}

const DEFAULT_LIMIT = 1000;

/**
 * Copies entries from the outbox to the remote store, oldest first, then removes them from the
 * outbox. A copy that was cut short is copied again: the remote store skips entries it has.
 */
export async function forward(
  deps: ForwardDeps,
  options: ForwardOptions = {},
): Promise<ForwardRun> {
  const limit = options.limit ?? DEFAULT_LIMIT;
  const batch = await deps.intake.intake!({ limit });

  if (batch.length === 0) return { forwarded: 0, more: false };

  const forwarded = await deps.remote.insertForwarded(batch);

  // Only after the remote store has them: a crash in between copies them again.
  await deps.intake.deleteIntake!(
    batch.map((item) => ({ tenantId: item.entry.tenantId, id: item.entry.id })),
  );

  return { forwarded, more: batch.length === limit };
}
