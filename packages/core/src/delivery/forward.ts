import type { DatabaseAdapter } from '~/adapter.ts';
import { checkRunLimit } from './loop.ts';

export interface ForwardDeps {
  /** The app's database, which holds the outbox. */
  intake: DatabaseAdapter<unknown>;
  /** The log database, where entries finally live. */
  log: DatabaseAdapter<unknown>;
}

export interface ForwardOptions {
  /** The most entries copied in this run. Defaults to 1000. */
  limit?: number;
}

export interface ForwardRun {
  /** Entries copied, new to the log database. */
  forwarded: number;
  /** `true` when the outbox may hold more right away. */
  more: boolean;
}

const DEFAULT_LIMIT = 1000;

/**
 * Copies entries from the outbox to the log database, oldest first, then removes them from the
 * outbox. A copy that was cut short is copied again: the log database skips entries it has.
 */
export async function forward(
  deps: ForwardDeps,
  options: ForwardOptions = {},
): Promise<ForwardRun> {
  checkRunLimit(options.limit);

  const limit = options.limit ?? DEFAULT_LIMIT;
  const batch = await deps.intake.intake!({ limit });

  if (batch.length === 0) return { forwarded: 0, more: false };

  const forwarded = await deps.log.insertForwarded(batch);

  // Only after the log database has them: a crash in between copies them again.
  await deps.intake.deleteIntake!(
    batch.map((item) => ({ tenantId: item.entry.tenantId, id: item.entry.id })),
  );

  return { forwarded, more: batch.length === limit };
}
