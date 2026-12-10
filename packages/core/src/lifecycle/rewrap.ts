import { AuditConfigError, AuditValidationError } from '~/errors.ts';
import type { KeyStore } from '~/adapter.ts';
import type { ActorInput, AuditEvent } from '~/events/index.ts';
import { AuditLogKeysRewrapped } from './events.ts';

export interface RewrapOptions {
  /** Keys per batch, 1 to 10 000. Defaults to 500. */
  batchSize?: number;
}

export interface RewrapReport {
  /** The KEK every key is now wrapped with. */
  kekId: string;
  /** Keys rewrapped by this run, in each tenant. */
  tenants: { tenantId: string; count: number }[];
}

export interface RewrapDeps {
  keyStore(): Promise<KeyStore<unknown>>;
  /** Who runs it, from the context. */
  actor(): ActorInput | undefined;
  /** Writes `event` with `context` bound in. */
  log(
    context: { tenantId: string; actor: ActorInput },
    event: AuditEvent,
    input: Record<string, unknown>,
  ): Promise<unknown>;
}

const DEFAULT_BATCH = 500;
const MAX_BATCH = 10_000;

/**
 * Wraps every live data key with the current KEK, a batch at a time, and logs each batch in
 * each tenant it touched. Stopped part way, it picks up where it stopped when run again.
 */
export async function rewrapKeys(
  deps: RewrapDeps,
  options: RewrapOptions = {},
): Promise<RewrapReport> {
  const batchSize = options.batchSize ?? DEFAULT_BATCH;

  if (!Number.isSafeInteger(batchSize) || batchSize < 1 || batchSize > MAX_BATCH) {
    throw new AuditValidationError(`batchSize must be a whole number from 1 to ${MAX_BATCH}`);
  }

  const store = await deps.keyStore();

  if (store.rewrap === undefined) {
    throw new AuditConfigError('This key store cannot rewrap its keys');
  }

  const actor: ActorInput = deps.actor() ?? { type: 'system', name: 'auditeur' };
  const totals = new Map<string, number>();
  let kekId = '';
  let after: string | null = null;

  do {
    const batch = await store.rewrap(batchSize, after);

    kekId = batch.kekId;

    for (const { tenantId, count } of batch.tenants) {
      totals.set(tenantId, (totals.get(tenantId) ?? 0) + count);
      await deps.log({ tenantId, actor }, AuditLogKeysRewrapped, { metadata: { kekId, count } });
    }

    after = batch.next;
  } while (after !== null);

  return {
    kekId,
    tenants: Array.from(totals, (pair) => ({ tenantId: pair[0], count: pair[1] })),
  };
}
