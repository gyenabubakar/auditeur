import type { Json } from '~/canonicalize.ts';
import type { ActorView, Redacted, TargetView, UserView } from '~/types.ts';
import type { AuditEntryView, Description, DescriptionPart } from './view.ts';

const ACTOR_TYPES = new Set(['user', 'api_key', 'system', 'agent', 'impersonation', 'anonymous']);

/**
 * Builds a description from a template, keeping each value as its own part:
 *
 * ```ts
 * describe: { en: (e) => d`${e.actor} changed ${e.affectedUser}'s role to ${e.changes?.after?.role}` }
 * ```
 *
 * A value that is `undefined` or `null` was not given, so the sentence cannot be said: `d`
 * throws, and the reader shows `{actor} — {label} — {target}` instead. For a field that can be
 * missing, check it first and pick the sentence:
 *
 * ```ts
 * describe: {
 *   en: (e) =>
 *     e.changes?.after?.role
 *       ? d`${e.actor} changed ${e.affectedUser}'s role to ${e.changes.after.role}`
 *       : d`${e.actor} tried to change ${e.affectedUser}'s role`,
 * }
 * ```
 */
export function d(strings: TemplateStringsArray, ...values: unknown[]): Description {
  const parts: Description = [];

  for (const [index, text] of strings.entries()) {
    if (text !== '') parts.push({ kind: 'text', text });

    if (index >= values.length) continue;

    const value = values[index];

    if (value === undefined || value === null) {
      throw new TypeError(`d: value ${index + 1} of the sentence is ${String(value)}`);
    }

    if (isDescription(value)) parts.push(...value);
    else parts.push(partOf(value));
  }

  return parts;
}

const PART_KINDS = new Set(['text', 'actor', 'target', 'user', 'value', 'redacted']);

/** A whole sentence, such as the `base` an extended event's `describe` gets, goes in part by part. */
function isDescription(value: unknown): value is Description {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.every(
      (part) =>
        typeof part === 'object' &&
        part !== null &&
        PART_KINDS.has((part as { kind?: unknown }).kind as string) &&
        Object.keys(part).length === 2,
    )
  );
}

function partOf(value: unknown): DescriptionPart {
  if (isRedacted(value)) return { kind: 'redacted', reason: value.$redacted };

  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return { kind: 'value', value: jsonValue(value) };
  }

  const object = value as Record<string, unknown>;

  // An agent actor has an `id` too: only `onBehalfOf` tells it from a target of type `agent`.
  const isActor = !('id' in object) || 'onBehalfOf' in object;

  if (typeof object.type === 'string' && ACTOR_TYPES.has(object.type) && isActor) {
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

/**
 * The value for `locale` (`pt-BR`), else for its language (`pt`), else for another locale of
 * that language (`pt` finds `pt-BR`), else for English. Case does not matter: `pt-br` is `pt-BR`.
 */
export function inLocale<T>(values: Readonly<Record<string, T>>, locale: string): T | undefined {
  const keys = Object.keys(values);
  const wanted = locale.toLowerCase();
  const language = wanted.split('-')[0]!;
  const key =
    keys.find((k) => k.toLowerCase() === wanted) ??
    keys.find((k) => k.toLowerCase() === language) ??
    keys.find((k) => k.toLowerCase().startsWith(`${language}-`)) ??
    keys.find((k) => k === 'en');

  return key === undefined ? undefined : values[key];
}

/**
 * "actor — label — target", for an event with no description in any language. Without a
 * label, the action code.
 */
export function plainSentence(view: AuditEntryView, label = view.action): Description {
  const parts: Description = [
    { kind: 'actor', actor: view.actor },
    { kind: 'text', text: ` — ${label}` },
  ];

  if (view.target !== null) {
    parts.push({ kind: 'text', text: ' — ' }, { kind: 'target', target: view.target });
  }

  return parts;
}

/** The same words as the outcome in the UI translations of `@auditeur/svelte`. */
const DENIED: Readonly<Record<string, string>> = {
  en: 'Denied: ',
  de: 'Abgelehnt: ',
  fr: 'Refusé : ',
  es: 'Denegado: ',
  'pt-BR': 'Negado: ',
  ja: '拒否：',
  'zh-CN': '已拒绝：',
  it: 'Negato: ',
  nl: 'Geweigerd: ',
  ko: '거부됨: ',
  ar: 'مرفوض: ',
  he: 'נדחה: ',
};

/**
 * Sentences say what happened, "Lin removed Sam", so a refused one is marked. The mark comes
 * first: a narrow column cuts the end off.
 */
export function markDenied(description: Description, locale: string): Description {
  return [{ kind: 'text', text: inLocale(DENIED, locale)! }, ...description];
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
