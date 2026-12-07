import { canonicalize } from '../canonicalize.ts';
import { utf8 } from '../encoding.ts';
import { FORMAT_VERSION, sha256Hex } from '../seal-hash.ts';
import { ulid } from '../ulid.ts';
import { encrypt, maskSecrets, privacyTargets } from './privacy.ts';
import { actorOf, actorSubjectId, originOf, targetSnapshot, userSnapshot } from './snapshots.ts';
import type { IndexColumns, SubjectRef } from '../adapter.ts';
import type { Json } from '../canonicalize.ts';
import type {
  Actor,
  AuditEntry,
  Changes,
  Origin,
  Outcome,
  TargetSnapshot,
  UserSnapshot,
} from '../types.ts';
import type { BuildRequest, Built } from './types.ts';

/** Resolves snapshots, masks secrets, encrypts, and encodes the body (spec section 3). */
export async function build(request: BuildRequest): Promise<Built> {
  const p = request.prepared;
  const id = ulid();
  const actor = await actorOf(p.actor, request);
  const target = p.target === null ? null : await targetSnapshot(p.target, request);
  const affectedUser = p.affectedUser === null ? null : await userSnapshot(p.affectedUser, request);

  const origin = p.origin === null ? null : await originOf(p.origin, request);

  const body: Record<string, Json> = {
    format: FORMAT_VERSION,
    id,
    tenantId: p.tenantId,
    action: p.event.action,
    eventVersion: p.event.options.version,
    source: p.event.options.source,
    actor: actor as unknown as Json,
    target: target as unknown as Json,
    affectedUser: affectedUser as unknown as Json,
    outcome: p.outcome,
    denialReason: p.denialReason,
    // Copies: masking and encryption change the body in place, and a staged entry can be
    // written again (a retried logBatch), so its prepared data must stay untouched.
    changes: structuredClone(p.changes) as unknown as Json,
    metadata: structuredClone(p.metadata),
    origin: origin as unknown as Json,
    requestId: p.requestId,
    causedBy: request.causedBy,
    batchId: request.batchId,
    idempotencyKey: p.idempotencyKey,
    occurredAt: p.occurredAt,
  };

  await maskSecrets(body, request);

  const visible = structuredClone(body);
  const subjects = subjectRefs(actor, affectedUser);

  if (target !== null && p.event.options.targetIsPerson) {
    subjects.push({ subjectId: target.id, role: 'target' });
  }

  await encrypt(
    body,
    privacyTargets({ body, actor, target, affectedUser, request, subjects }),
    request,
  );

  const text = canonicalize(body);

  return {
    row: {
      tenantId: p.tenantId,
      id,
      format: FORMAT_VERSION,
      body: utf8(text),
      bodyHash: await sha256Hex(text),
      index: indexOf(body, actor, actorSubjectId(actor)),
      subjects: dedupe(subjects),
    },
    entry: logicalEntry(visible),
  };
}

function subjectRefs(actor: Actor, affectedUser: UserSnapshot | null): SubjectRef[] {
  const refs: SubjectRef[] = [];

  switch (actor.type) {
    case 'user':
      refs.push({ subjectId: actor.user.id, role: 'actor' });
      break;

    case 'api_key':
      refs.push({ subjectId: actor.issuedBy.id, role: 'issuer' });
      break;

    case 'agent':
      if (actor.onBehalfOf !== null) {
        refs.push({ subjectId: actor.onBehalfOf.id, role: 'principal' });
      }

      break;

    case 'impersonation':
      refs.push({ subjectId: actor.operator.id, role: 'operator' });
      refs.push({ subjectId: actor.subject.id, role: 'actor' });
      break;

    default:
      break;
  }

  if (affectedUser !== null) refs.push({ subjectId: affectedUser.id, role: 'affected_user' });

  return refs;
}

function dedupe(refs: SubjectRef[]): SubjectRef[] {
  const seen = new Set<string>();

  return refs.filter((ref) => {
    const key = `${ref.subjectId}\u0000${ref.role}`;

    if (seen.has(key)) return false;

    seen.add(key);

    return true;
  });
}

/** The search columns, copied from the body. Ids only: nothing here is encrypted. */
function indexOf(body: Record<string, Json>, actor: Actor, owner: string | null): IndexColumns {
  const target = body.target as TargetSnapshot | null;
  const affectedUser = body.affectedUser as UserSnapshot | null;
  const origin = body.origin as Origin | null;
  const changes = body.changes as Changes | null;

  return {
    action: body.action as string,
    actorType: actor.type,
    actorId: actor.type === 'api_key' ? actor.key.id : owner,
    affectedUserId: affectedUser?.id ?? null,
    targetType: target?.type ?? null,
    targetId: target?.id ?? null,
    outcome: body.outcome as Outcome,
    changedFields: changes?.fields ?? [],
    requestId: body.requestId as string | null,
    country: origin?.country ?? null,
    occurredAt: body.occurredAt as string | null,
    idempotencyKey: body.idempotencyKey as string | null,
  };
}

function logicalEntry(body: Record<string, Json>): Omit<AuditEntry, 'recordedAt'> {
  const { format: _format, ...rest } = body;

  return { ...(rest as unknown as Omit<AuditEntry, 'recordedAt'>), seal: null };
}
