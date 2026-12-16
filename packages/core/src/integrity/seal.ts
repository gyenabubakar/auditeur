import { checkRunLimit, startLoop } from '~/delivery/loop.ts';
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

/** One run of `seal()`. `anchor: false` leaves sending to anchors to the caller. */
export interface SealPass extends SealRunOptions {
  anchor?: boolean;
}

/** Seals each tenant's pending entries, then signs checkpoints and certificates, and anchors. */
export async function seal(deps: SealDeps, runOptions: SealPass = {}): Promise<SealRun> {
  checkRunLimit(runOptions.limit);

  const { db } = deps;
  const anchor = runOptions.anchor ?? true;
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

  if (anchor && deps.anchors.length > 0) {
    const anchored = await publishToAnchors(db, deps.anchors, { limit });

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

export interface SealerDeps {
  db: DatabaseAdapter<unknown>;
  anchors: readonly Anchor[];
  sealOnce(options: SealPass): Promise<SealRun>;
}

/**
 * Sealing and anchoring run in two loops, so a slow anchor never delays a seal or a checkpoint.
 * `stop()` stops waiting for a send to an anchor that is in progress; it does not cancel it.
 */
export function startSealer(deps: SealerDeps, options: SealerOptions): Sealer {
  checkRunLimit(options.limit);

  const loopOptions = {
    intervalMs: options.intervalMs ?? DEFAULT_SEAL_INTERVAL_MS,
    onError: options.onError ?? ((error: unknown) => console.error('auditeur sealer:', error)),
  };

  const limit = options.limit ?? DEFAULT_SEAL_LIMIT;
  const aborter = new AbortController();
  const sealing = startLoop(async () => {
    const run = await deps.sealOnce({ limit, anchor: false });

    return { more: run.more, errors: [] };
  }, loopOptions);
  const loops = [sealing];

  if (deps.anchors.length > 0) {
    loops.push(
      startLoop(async () => {
        const run = await publishToAnchors(deps.db, deps.anchors, {
          limit,
          signal: aborter.signal,
        });

        return { more: run.more, errors: run.errors };
      }, loopOptions),
    );
  }

  return {
    async stop() {
      aborter.abort();
      await Promise.all(loops.map((loop) => loop.stop()));
    },
  };
}
