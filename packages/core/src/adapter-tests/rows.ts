import { canonicalize } from '~/canonicalize.ts';
import { utf8 } from '~/encoding.ts';
import { sha256Hex } from '~/seal-hash.ts';
import { ulid } from '~/ulid.ts';
import type { IndexColumns, NewEntry } from '~/adapter.ts';

export interface RowOptions {
  tenantId?: string;
  id?: string;
  idempotencyKey?: string | null;
  bodyText?: string;
}

/** A minimal entry whose search columns match its body, as the write path makes them. */
export async function row(options: RowOptions = {}): Promise<NewEntry> {
  const tenantId = options.tenantId ?? 'tenant_conformance';
  const id = options.id ?? ulid();
  const index: IndexColumns = {
    action: 'conformance.row_written',
    actorType: 'system',
    actorId: null,
    affectedUserId: null,
    targetType: null,
    targetId: null,
    outcome: 'allowed',
    changedFields: [],
    requestId: null,
    callId: null,
    agentId: null,
    agentName: null,
    country: null,
    occurredAt: null,
    idempotencyKey: options.idempotencyKey ?? null,
    tier: null,
  };

  const bodyText =
    options.bodyText ??
    canonicalize({
      format: 1,
      id,
      tenantId,
      action: index.action,
      actor: { type: 'system', name: 'conformance' },
      target: null,
      affectedUser: null,
      outcome: 'allowed',
      changes: null,
      origin: null,
      requestId: null,
      callId: null,
      occurredAt: null,
      idempotencyKey: index.idempotencyKey,
      tier: index.tier,
    });

  return {
    tenantId,
    id,
    format: 1,
    body: utf8(bodyText),
    bodyHash: await sha256Hex(bodyText),
    index,
    subjects: [],
    directory: [],
  };
}
