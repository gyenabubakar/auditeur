import type { Json } from '~/canonicalize.ts';
import type { Redacted } from '~/decode.ts';
import type { ActorView, Description, DescriptionPart, TargetView, UserView } from './view.ts';

const ACTOR_TYPES = new Set(['user', 'api_key', 'system', 'agent', 'impersonation', 'anonymous']);

/**
 * Builds a description from a template, keeping each value as its own part:
 *
 * ```ts
 * describe: { en: (e) => d`${e.actor} changed ${e.affectedUser}'s role to ${e.changes?.after?.role}` }
 * ```
 */
export function d(strings: TemplateStringsArray, ...values: unknown[]): Description {
  const parts: Description = [];

  for (const [index, text] of strings.entries()) {
    if (text !== '') parts.push({ kind: 'text', text });

    if (index < values.length) parts.push(partOf(values[index]));
  }

  return parts;
}

function partOf(value: unknown): DescriptionPart {
  if (isRedacted(value)) return { kind: 'redacted', reason: value.$redacted };

  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return { kind: 'value', value: jsonValue(value) };
  }

  const object = value as Record<string, unknown>;

  if (typeof object.type === 'string' && ACTOR_TYPES.has(object.type) && !('id' in object)) {
    return { kind: 'actor', actor: value as ActorView };
  }

  if (typeof object.type === 'string' && typeof object.id === 'string') {
    return { kind: 'target', target: value as TargetView };
  }

  if (typeof object.id === 'string' && 'email' in object) {
    return { kind: 'user', user: value as UserView };
  }

  return { kind: 'value', value: jsonValue(value) };
}

/**
 * A description value as JSON, so a description can go into an export or to a browser:
 * dates become ISO strings, big integers become strings, and what JSON cannot hold
 * (`undefined`, functions) becomes `null`.
 */
export function jsonValue(value: unknown): Json {
  const text = JSON.stringify(value, (_key, inner: unknown) =>
    typeof inner === 'bigint' ? inner.toString() : inner,
  ) as string | undefined;

  return text === undefined ? null : (JSON.parse(text) as Json);
}

/** A description a `describe()` function returned, with every value as JSON. */
export function jsonDescription(description: Description): Description {
  return description.map((part) =>
    part.kind === 'value' ? { kind: 'value', value: jsonValue(part.value) } : part,
  );
}

/** The description as plain text, for CSV and logs. */
export function toText(description: Description): string {
  return description.map(textOf).join('');
}

function textOf(part: DescriptionPart): string {
  switch (part.kind) {
    case 'text':
      return part.text;

    case 'actor':
      return actorName(part.actor);

    case 'user':
      return userName(part.user);

    case 'target':
      return shown(part.target.name) ?? `${part.target.type} ${part.target.id}`;

    case 'redacted':
      return part.reason === 'erased' ? 'erased' : 'hidden';

    default:
      return typeof part.value === 'string' ? part.value : JSON.stringify(part.value ?? null);
  }
}

export function actorName(actor: ActorView): string {
  switch (actor.type) {
    case 'user':
      return userName(actor.user);

    case 'api_key':
      return `API key ${actor.key.name ?? actor.key.id}`;

    case 'system':
    case 'agent':
      return actor.name;

    case 'impersonation':
      return `${userName(actor.operator)} (as ${userName(actor.subject)})`;

    default:
      return 'anonymous';
  }
}

/** A person's name, else email, else id. Someone whose data was erased is an "erased user". */
export function userName(user: UserView): string {
  if (isRedacted(user.name) && user.name.$redacted === 'erased') return 'erased user';

  return shown(user.name) ?? shown(user.email) ?? user.id;
}

function shown(value: string | null | Redacted): string | null {
  return typeof value === 'string' ? value : null;
}

export function isRedacted(value: unknown): value is Redacted {
  return (
    typeof value === 'object' &&
    value !== null &&
    '$redacted' in value &&
    Object.keys(value).length === 1
  );
}
