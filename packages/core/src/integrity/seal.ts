import { AuditAdapterError } from '~/errors.ts';
import type { DatabaseAdapter, SealResult } from '~/adapter.ts';
import type { Sealer, SealerOptions, SealRun, SealRunOptions } from '~/auditeur-types.ts';
import { checkpointTenant, publishToAnchors } from './checkpointer.ts';
import { certifyErasures } from './records.ts';
import type { Anchor } from './anchor.ts';
import type { CheckpointPolicy } from './checkpointer.ts';
import type { Keyring } from './keyring.ts';

export interface SealDeps {
  db: DatabaseAdapter<unknown>;
  keyring(): Promise<Keyring>;
  policy: CheckpointPolicy;
  anchors: readonly Anchor[];
}

export const DEFAULT_SEAL_LIMIT = 1000;
const DEFAULT_SEAL_INTERVAL_MS = 1000;

/** Seals each tenant's pending entries, then signs checkpoints and certificates, and anchors. */
export async function seal(deps: SealDeps, runOptions: SealRunOptions = {}): Promise<SealRun> {
  const { db } = deps;
  const limit = runOptions.limit ?? DEFAULT_SEAL_LIMIT;
  const tenants =
    runOptions.tenantId === undefined ? await db.pendingTenants({ limit }) : [runOptions.tenantId];
  const run: SealRun = {
    sealed: 0,
    tenants: 0,
    more: tenants.length === limit,
    checkpoints: 0,
    anchored: 0,
    anchorErrors: [],
    certificates: 0,
  };

  const failures: unknown[] = [];

  // One tenant that cannot be sealed must not hold up the others: it is the longest
  // waiting, so it would come first in every run.
  for (const tenantId of tenants) {
    let result: SealResult;

    try {
      result = await db.seal(tenantId, { limit });
    } catch (error) {
      failures.push(new AuditAdapterError(`Sealing ${tenantId} failed`, { cause: error }));
      continue;
    }

    run.sealed += result.sealed;

    if (result.sealed > 0) run.tenants += 1;

    if (result.sealed === limit) run.more = true;
  }

  const { signer } = await deps.keyring();

  if (signer !== null) {
    let due: string[];

    if (runOptions.tenantId === undefined) {
      due = await db.checkpointsDue({ ...deps.policy, limit });
    } else {
      due = [runOptions.tenantId];
    }

    for (const tenantId of due) {
      try {
        if ((await checkpointTenant(db, tenantId, { key: signer, policy: deps.policy })) !== null) {
          run.checkpoints += 1;
        }
      } catch (error) {
        failures.push(
          new AuditAdapterError(`Signing a checkpoint for ${tenantId} failed`, { cause: error }),
        );
      }
    }
  }

  if (signer !== null) {
    try {
      run.certificates = await certifyErasures(db, signer, limit);
    } catch (error) {
      failures.push(new AuditAdapterError('Signing erasure certificates failed', { cause: error }));
    }
  }

  if (deps.anchors.length > 0) {
    const anchored = await publishToAnchors(db, deps.anchors, limit);

    run.anchored = anchored.published;
    run.anchorErrors = anchored.errors;
  }

  if (failures.length > 0) {
    throw new AuditAdapterError(
      `Sealing failed for ${failures.length} of ${tenants.length} tenants; the others were sealed (${run.sealed} entries)`,
      { cause: new AggregateError(failures) },
    );
  }

  return run;
}

export function startSealer(
  sealOnce: (options: SealRunOptions) => Promise<SealRun>,
  options: SealerOptions,
): Sealer {
  const intervalMs = options.intervalMs ?? DEFAULT_SEAL_INTERVAL_MS;
  const onError = options.onError ?? ((error: unknown) => console.error('auditeur sealer:', error));
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running: Promise<void> | undefined;

  function schedule(delay: number): void {
    if (stopped) return;

    timer = setTimeout(() => {
      running = tick();
    }, delay);
    // A sealer alone should not keep a Node process running.
    (timer as { unref?: () => void }).unref?.();
  }

  async function tick(): Promise<void> {
    let delay = intervalMs;

    try {
      const run = await sealOnce(options.limit === undefined ? {} : { limit: options.limit });

      for (const error of run.anchorErrors) onError(error);

      if (run.more) delay = 0;
    } catch (error) {
      onError(error);
    }

    schedule(delay);
  }

  schedule(0);

  return {
    async stop() {
      stopped = true;
      clearTimeout(timer);
      await running;
    },
  };
}
