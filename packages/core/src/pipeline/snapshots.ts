import { isPlainObject, label, wellFormed } from '~/data.ts';
import type { ActorInput, OriginInput, TargetRef, UserRef } from '~/events/index.ts';
import type { Actor, Origin, TargetSnapshot, UserSnapshot } from '~/types.ts';
import { missing, optionalText, refOf } from './checks.ts';
import type { BuildRequest } from './types.ts';

/** Caches a lookup in the context, so it runs once per request, not once ever. */
function cached<T>(request: BuildRequest, key: string, load: () => Promise<T>): Promise<T> {
  const cache = request.prepared.store.cache;
  let value = cache.get(key) as Promise<T> | undefined;

  if (value === undefined) {
    value = load();
    cache.set(key, value);
    value.catch(() => cache.delete(key));
  }

  return value;
}

/** An id-only reference is resolved with `resolveUser`; otherwise missing fields are `null`. */
export async function userSnapshot(ref: UserRef, request: BuildRequest): Promise<UserSnapshot> {
  refOf(ref, 'user');

  const resolve = request.resolvers.resolveUser;
  const idOnly = Object.keys(ref).every((key) => key === 'id');

  if (!idOnly || resolve === undefined) {
    return { id: ref.id, email: ref.email ?? null, name: ref.name ?? null };
  }

  const resolved = await cached(
    request,
    `user\u0000${request.prepared.tenantId}\u0000${ref.id}`,
    async () => resolve(ref.id),
  );

  return {
    id: ref.id,
    email: optionalText(resolved?.email, 'resolveUser().email'),
    name: optionalText(resolved?.name, 'resolveUser().name'),
  };
}

export async function targetSnapshot(
  ref: TargetRef,
  request: BuildRequest,
): Promise<TargetSnapshot> {
  const type = request.prepared.event.options.target!;
  const resolve = request.resolvers.resolveTarget?.[type];

  if (ref.name !== undefined || resolve === undefined) {
    return { type, id: ref.id, name: ref.name ?? null };
  }

  const key = `target\u0000${request.prepared.tenantId}\u0000${type}\u0000${ref.id}`;
  const resolved = await cached(request, key, async () => resolve(ref.id));

  return { type, id: ref.id, name: optionalText(resolved?.name, 'resolveTarget().name') };
}

export async function actorOf(input: ActorInput, request: BuildRequest): Promise<Actor> {
  if (!isPlainObject(input)) missing('actor must be an object with a type');

  switch (input.type) {
    case 'user':
      return {
        type: 'user',
        user: await userSnapshot('user' in input ? input.user : { id: input.id }, request),
      };

    case 'api_key': {
      const key = refOf(input.key, 'actor.key');

      return {
        type: 'api_key',
        key: {
          id: key.id,
          name: optionalText(key.name, 'actor.key.name'),
          prefix: optionalText(key.prefix, 'actor.key.prefix'),
        },
        issuedBy: await userSnapshot(input.issuedBy, request),
      };
    }

    case 'system':
      return { type: 'system', name: nameOf(input.name) };

    case 'agent':
      checkAgentActor(input);

      return {
        type: 'agent',
        id: input.id ?? null,
        name: input.name,
        verified: input.verified === true,
        onBehalfOf: input.onBehalfOf == null ? null : await userSnapshot(input.onBehalfOf, request),
      };

    case 'impersonation':
      return {
        type: 'impersonation',
        operator: await userSnapshot(input.operator, request),
        subject: await userSnapshot(input.subject, request),
      };

    case 'anonymous':
      return { type: 'anonymous' };

    default:
      return missing(`actor.type must be user, api_key, system, agent, impersonation or anonymous`);
  }
}

export async function originOf(input: OriginInput, request: BuildRequest): Promise<Origin> {
  const ip = optionalText(input.ip, 'origin.ip');
  const resolve = request.resolvers.resolveCountry;
  let country = optionalText(input.country, 'origin.country');

  if (country === null && ip !== null && resolve !== undefined) {
    country = optionalText(await resolve(ip), 'resolveCountry()');
  }

  if (country !== null && !/^[A-Z]{2}$/.test(country)) {
    missing(`origin.country must be a two-letter code in upper case, not "${country}"`);
  }

  return { ip, userAgent: optionalText(input.userAgent, 'origin.userAgent'), country };
}

/** An agent's id and name are in search columns, and a client may choose them. */
function agentLabel(value: unknown, where: string): string {
  if (typeof value !== 'string' || value === '') missing(`${where} must be a non-empty string`);

  return label(value, where);
}

type AgentActorInput = Extract<ActorInput, { type: 'agent' }>;

/** The checks an agent actor must pass, with no lookup: the agent adapters run them before a tool runs. */
export function checkAgentActor(input: AgentActorInput): void {
  if (input.id != null) agentLabel(input.id, 'actor.id');

  agentLabel(input.name, 'actor.name');

  if (input.onBehalfOf != null) refOf(input.onBehalfOf, 'user');
}

function nameOf(value: unknown): string {
  if (typeof value !== 'string' || value === '') missing('actor.name must be a non-empty string');

  return wellFormed(value, 'actor.name');
}

/** The person behind the actor, whose key encrypts the origin. `null` if there is none. */
export function actorSubjectId(actor: Actor): string | null {
  switch (actor.type) {
    case 'user':
      return actor.user.id;

    case 'api_key':
      return actor.issuedBy.id;

    case 'agent':
      return actor.onBehalfOf?.id ?? null;

    case 'impersonation':
      return actor.operator.id;

    default:
      return null;
  }
}
