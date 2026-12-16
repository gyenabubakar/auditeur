import { callerObject, identifier, isPlainObject, setOwn, wellFormed } from '~/data.ts';
import { diff } from '~/diff.ts';
import { AuditTenantError, AuditValidationError } from '~/errors.ts';
import { declaredKeys, hidePrivateIssues, issueKeys, validate } from '~/schema.ts';
import { sha256Hex } from '~/seal-hash.ts';
import type { JsonObject } from '~/canonicalize.ts';
import type {
  ActorInput,
  AgentContext,
  EventHandle,
  OriginInput,
  TargetRef,
  UserRef,
} from '~/events/index.ts';
import type { Changes } from '~/types.ts';
import { missing, refOf } from './checks.ts';
import type { Prepared, PrepareRequest } from './types.ts';

const INPUT_KEYS = new Set([
  'tx',
  'tenantId',
  'actor',
  'requestId',
  'origin',
  'target',
  'affectedUser',
  'changes',
  'metadata',
  'occurredAt',
  'idempotencyKey',
]);

/** Merges the context into the input and checks it against the event and its schemas. */
export async function prepare(request: PrepareRequest): Promise<Prepared> {
  const { event } = request;
  const input = checkInputKeys(request);
  const context = request.store.context;
  const where = event.action;
  const tenantId = tenantOf(input.tenantId ?? context.tenantId ?? request.defaultTenant);

  const actor = actingAs(
    (input.actor ??
      context.actor ??
      missing(`${where}: no actor in the input or the context`)) as ActorInput,
    context.agent,
  );
  const target = targetOf(event, input.target);
  const affectedUser = affectedUserOf(event, input.affectedUser);
  let idempotencyKey = optionalString(input.idempotencyKey ?? null, 'idempotencyKey');

  // A refused look is always logged: only allowed views count as one per window.
  if (request.mode !== 'deny') {
    const subject = affectedUser?.id ?? target?.id ?? null;

    idempotencyKey ??= await accessKey(event, { tenantId, actor, subject });
  }

  return {
    event,
    store: request.store,
    tenantId,
    actor,
    target,
    affectedUser,
    outcome: request.mode === 'deny' ? 'denied' : 'allowed',
    denialReason: request.mode === 'deny' ? reasonOf(input.reason) : null,
    changes: await changesOf(event, input.changes, request.mode !== 'deny'),
    metadata: await metadataOf(event, input.metadata),
    origin: optionalObject<OriginInput>(input.origin ?? context.origin ?? null, 'origin'),
    requestId: optionalString(input.requestId ?? context.requestId ?? null, 'requestId'),
    callId: request.store.call?.id ?? null,
    idempotencyKey,
    occurredAt: occurredAtOf(event, input.occurredAt),
  };
}

/**
 * While an agent acts for a person, an entry written as that person is stored as the agent
 * acting for them. Any other user in the context is left alone.
 */
function actingAs(actor: ActorInput, agent: AgentContext | undefined): ActorInput {
  if (agent?.onBehalfOf == null || !isPlainObject(actor) || actor.type !== 'user') return actor;

  const user = 'user' in actor ? actor.user : { id: actor.id };

  if (user.id !== agent.onBehalfOf.id) return actor;

  return {
    type: 'agent',
    id: agent.id,
    name: agent.name,
    verified: agent.verified,
    onBehalfOf: { ...agent.onBehalfOf, ...user },
  };
}

interface AccessView {
  tenantId: string;
  actor: ActorInput;
  subject: string | null;
}

/**
 * The same key for one actor's views of one person in one window, so the database keeps the
 * first and drops the rest.
 */
async function accessKey(event: EventHandle, view: AccessView): Promise<string | null> {
  const access = event.options.access;

  if (access === null) return null;

  const window = Math.floor(Date.now() / (access.windowMinutes * 60_000));
  const hash = await sha256Hex(
    JSON.stringify([event.action, view.tenantId, actorKey(view.actor), view.subject, window]),
  );

  return `access:${hash.slice(0, 40)}`;
}

function actorKey(actor: ActorInput): string {
  switch (actor.type) {
    case 'user':
      return `user:${'id' in actor ? actor.id : actor.user.id}`;

    case 'api_key':
      return `api_key:${actor.key.id}`;

    case 'system':
      return `system:${actor.name}`;

    case 'agent':
      return `agent:${actor.id ?? actor.name}`;

    case 'impersonation':
      return `impersonation:${actor.operator.id}:${actor.subject.id}`;

    default:
      return 'anonymous';
  }
}

function checkInputKeys(request: PrepareRequest): Record<string, unknown> {
  if (!isPlainObject(request.input)) {
    throw new AuditValidationError(`${request.event.action}: the input must be an object`);
  }

  for (const key of Object.keys(request.input)) {
    const allowed = INPUT_KEYS.has(key) || (key === 'reason' && request.mode === 'deny');

    if (!allowed || (key === 'tx' && request.mode !== 'log')) {
      throw new AuditValidationError(`${request.event.action}: unknown input field "${key}"`);
    }
  }

  return request.input;
}

function tenantOf(value: unknown): string {
  if (typeof value !== 'string' || value === '') {
    throw new AuditTenantError(
      'No tenant: pass tenantId, set it in the context, or set tenant.default',
    );
  }

  return identifier(value, 'tenantId');
}

function reasonOf(value: unknown): string {
  if (typeof value !== 'string' || value.trim() === '') missing('deny() needs a reason');

  return wellFormed(value, 'reason');
}

function targetOf(event: EventHandle, value: unknown): TargetRef | null {
  if (event.options.target === undefined) {
    if (value !== undefined) missing(`${event.action} has no target`);

    return null;
  }

  if (value === undefined) missing(`${event.action} needs a target`);

  return refOf(value, 'target') as TargetRef;
}

function affectedUserOf(event: EventHandle, value: unknown): UserRef | null {
  const mode = event.options.affectedUser;

  if (value === undefined || value === null) {
    if (mode === 'required') missing(`${event.action} needs an affectedUser`);

    return null;
  }

  if (mode === 'none') missing(`${event.action} has no affectedUser`);

  return refOf(value, 'affectedUser') as UserRef;
}

async function changesOf(
  event: EventHandle,
  value: unknown,
  required: boolean,
): Promise<Changes | null> {
  const schema = event.options.changes;

  if (value === undefined) {
    if (required && schema !== undefined) missing(`${event.action} needs changes`);

    return null;
  }

  if (schema === undefined) missing(`${event.action} has no changes`);

  if (!isPlainObject(value)) missing('changes must be { before, after }');

  const before = await sideOf(event, value.before, 'changes.before');
  const after = await sideOf(event, value.after, 'changes.after');
  const result = diff(before, after);

  if (result === null) missing('changes.before and changes.after cannot both be null');

  // `fields` from diff() covers what the caller passed, undeclared columns included, so it is
  // checked against the sides as passed; the stored fields cover declared ones only.
  if (value.fields !== undefined) {
    const passed = diff(sideAsPassed(value.before), sideAsPassed(value.after));

    checkFields(value.fields, passed?.fields ?? []);
  }

  return result as Changes;
}

/**
 * Checks one side of `changes`, which is `Partial<T>`: it may hold only the fields that
 * changed. Only fields the schema declares are kept, so an undeclared column passed by
 * mistake is never stored.
 */
async function sideOf(
  event: EventHandle,
  value: unknown,
  where: string,
): Promise<JsonObject | null> {
  if (value === null) return null;

  const schema = event.options.changes!;
  const side = callerObject(value, where);
  const result = await validate(schema, side);

  // A complete side: keep the schema's output, for the fields the caller passed.
  if (result.issues === undefined) {
    return pickKeys(callerObject(result.value, where), new Set(Object.keys(side)));
  }

  // A partial side fails only for the fields it leaves out. Anything else is a real issue.
  const issues = result.issues.filter((issue) => {
    const key = issueKeys(issue)[0];

    return key === undefined || Object.hasOwn(side, key);
  });

  if (issues.length > 0) {
    throw new AuditValidationError(
      `${where} is not valid`,
      hidePrivateIssues(issues, markedPaths(event, 'changes')),
    );
  }

  const declared = declaredKeys(schema);

  if (declared === null) {
    missing(
      `${where} leaves out fields, and this changes schema cannot list the fields it declares. ` +
        'Pass whole records as before and after, or make the schema partial.',
    );
  }

  return pickKeys(side, declared);
}

function sideAsPassed(value: unknown): Record<string, unknown> | null {
  return isPlainObject(value) ? value : null;
}

function pickKeys(source: JsonObject, keys: ReadonlySet<string>): JsonObject {
  const picked: Record<string, JsonObject[string]> = {};

  for (const key of Object.keys(source)) {
    if (keys.has(key)) setOwn(picked, key, source[key]);
  }

  return picked;
}

/** The fields under privacy markers, relative to `changes` (each side) or `metadata`. */
function markedPaths(event: EventHandle, root: 'changes' | 'metadata'): string[][] {
  return Object.keys(event.options.privacy)
    .map((path) => path.split('.'))
    .filter((keys) => keys[0] === root)
    .map((keys) => keys.slice(1));
}

function checkFields(given: unknown, computed: readonly string[]): void {
  const valid = Array.isArray(given) && given.every((field) => typeof field === 'string');
  const sorted = valid ? [...new Set(given as string[])].sort() : [];

  if (!valid || sorted.join('\u0000') !== computed.join('\u0000')) {
    missing(`changes.fields does not match before and after: expected [${computed.join(', ')}]`);
  }
}

async function metadataOf(event: EventHandle, value: unknown): Promise<JsonObject> {
  const schema = event.options.metadata;

  if (schema === undefined) {
    if (value !== undefined) missing(`${event.action} has no metadata`);

    return {};
  }

  const result = await validate(schema, value ?? {});

  if (result.issues !== undefined) {
    throw new AuditValidationError(
      'metadata is not valid',
      hidePrivateIssues(result.issues, markedPaths(event, 'metadata')),
    );
  }

  return callerObject(result.value, 'metadata');
}

function occurredAtOf(event: EventHandle, value: unknown): string | null {
  if (event.options.source !== 'external') {
    if (value !== undefined) missing(`${event.action} is internal: its time is recordedAt`);

    return null;
  }

  const time = timeOf(value);

  // Years past 9999 would not fit the stored format (spec section 3.3), and Postgres has no year 0.
  if (Number.isNaN(time) || time < MIN_TIME || time > MAX_TIME) {
    missing(`${event.action} needs occurredAt as a Date or an RFC 3339 string, in years 0001-9999`);
  }

  return new Date(time).toISOString();
}

const RFC_3339 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;
const MIN_TIME = Date.parse('0001-01-01T00:00:00.000Z');
const MAX_TIME = Date.parse('9999-12-31T23:59:59.999Z');

/** Only RFC 3339 text: `new Date()` would also accept loose text like "March 3 2020". */
function timeOf(value: unknown): number {
  if (value instanceof Date) return value.getTime();

  if (typeof value !== 'string' || !RFC_3339.test(value) || !realDay(value)) return NaN;

  return Date.parse(value);
}

/** `Date.parse` moves 2026-02-30 to March 2: a day the month does not have is not a date. */
function realDay(value: string): boolean {
  const [year, month, day] = value.slice(0, 10).split('-').map(Number) as [number, number, number];
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];

  return days !== undefined && day >= 1 && day <= days;
}

function optionalString(value: unknown, where: string): string | null {
  if (value === null) return null;

  if (typeof value !== 'string' || value === '') missing(`${where} must be a non-empty string`);

  // Kept in search columns: requestId and idempotencyKey.
  return identifier(value, where);
}

function optionalObject<T>(value: unknown, where: string): T | null {
  if (value === null) return null;

  if (!isPlainObject(value)) missing(`${where} must be an object`);

  return value as T;
}
