import { encryptValue, fingerprint } from '~/crypto.ts';
import { getAt, identifier, setAt, wellFormed } from '~/data.ts';
import { jsonPointer } from '~/events/index.ts';
import type { DataKey, KeySet, SubjectRef } from '~/adapter.ts';
import type { Json } from '~/canonicalize.ts';
import type { MaskedSecret } from '~/crypto.ts';
import type { PiiSubject, SecretMask } from '~/events/index.ts';
import type { Actor, TargetSnapshot, UserSnapshot } from '~/types.ts';
import { missing } from './checks.ts';
import { actorSubjectId } from './snapshots.ts';
import type { BuildRequest } from './types.ts';

/** A value to encrypt, by its keys in the body. */
export interface Target {
  keys: string[];
  /** Whose key encrypts it. `null` means the entry's own key. */
  subject: string | null;
}

export interface TargetsRequest {
  body: Record<string, Json>;
  actor: Actor;
  target: TargetSnapshot | null;
  affectedUser: UserSnapshot | null;
  request: BuildRequest;
  /** Declared `pii` subjects are added here, so erasure can find the entry. */
  subjects: SubjectRef[];
}

interface SecretValue {
  keys: string[];
  mask: SecretMask;
}

/** Every `secret()` value present in the body. */
export function secretValues(body: Record<string, Json>, request: BuildRequest): SecretValue[] {
  const found: SecretValue[] = [];

  for (const [path, marker] of Object.entries(request.prepared.event.options.privacy)) {
    if (marker.kind !== 'secret') continue;

    for (const keys of bodyKeys(path)) {
      if (getAt(body, keys) !== undefined) found.push({ keys, mask: marker.mask });
    }
  }

  return found;
}

/** Replaces every `secret()` value with its mask, so it never reaches storage. */
export async function maskSecrets(
  body: Record<string, Json>,
  secrets: SecretValue[],
  keys: KeySet,
): Promise<void> {
  for (const secret of secrets) {
    const value = getAt(body, secret.keys) as Json;

    setAt(body, secret.keys, await mask(secret.mask, value, keys.tenant.get('secret-hmac')));
  }
}

async function mask(
  how: SecretMask,
  value: Json,
  hmacKey: DataKey | undefined,
): Promise<MaskedSecret> {
  if (how === 'drop') return { $secret: { v: 1, mask: 'drop', value: null } };

  if (how === 'fingerprint') {
    return {
      $secret: { v: 1, mask: 'fingerprint', value: await fingerprint(hmacKey!, value) },
    };
  }

  const text = how(value);

  if (typeof text !== 'string') missing('A secret mask function must return a string');

  // A mask that cuts text, like slice(0, 6), can split an emoji in two.
  return { $secret: { v: 1, mask: 'custom', value: wellFormed(text, 'the secret mask result') } };
}

/** `changes.x` covers `x` on both sides; `metadata.x` covers `x` in metadata. */
function bodyKeys(path: string): string[][] {
  const [root, ...rest] = path.split('.');

  if (root === 'changes') {
    return [
      ['changes', 'before', ...rest],
      ['changes', 'after', ...rest],
    ];
  }

  return [['metadata', ...rest]];
}

/** Every value to encrypt: built-in personal data, then the event's own markers. */
export function privacyTargets(args: TargetsRequest): Target[] {
  const owner = actorSubjectId(args.actor);
  const targets: Target[] = [...actorTargets(args.actor)];

  if (args.affectedUser !== null) targets.push(...userTargets(['affectedUser'], args.affectedUser));

  if (args.target !== null && args.request.prepared.event.options.targetIsPerson) {
    targets.push({ keys: ['target', 'name'], subject: args.target.id });
  }

  targets.push({ keys: ['origin', 'ip'], subject: owner });
  targets.push({ keys: ['origin', 'userAgent'], subject: owner });

  for (const [path, marker] of Object.entries(args.request.prepared.event.options.privacy)) {
    if (marker.kind === 'secret') continue;

    const subject = marker.kind === 'pii' ? subjectOf(marker.subject, args, owner) : null;

    for (const keys of bodyKeys(path)) {
      targets.push({ keys, subject });

      if (marker.kind === 'pii' && subject !== null && getAt(args.body, keys) != null) {
        args.subjects.push({ subjectId: subject, role: `pii:${jsonPointer(keys)}` });
      }
    }
  }

  // Deeper values first, so a marker on a parent object covers what is already encrypted.
  return targets.sort((a, b) => b.keys.length - a.keys.length);
}

function subjectOf(subject: PiiSubject, args: TargetsRequest, owner: string | null): string | null {
  if (subject === 'actor') return owner;

  if (subject === 'affectedUser') return args.affectedUser?.id ?? null;

  if (subject === 'target') return args.target?.id ?? null;

  const id = subject({
    tenantId: args.request.prepared.tenantId,
    actorSubjectId: owner,
    affectedUserId: args.affectedUser?.id ?? null,
    targetId: args.target?.id ?? null,
  });

  if (typeof id !== 'string' || id === '') missing('A pii() subject function must return an id');

  return identifier(id, 'the pii() subject id');
}

function userTargets(base: string[], user: UserSnapshot): Target[] {
  return [
    { keys: [...base, 'email'], subject: user.id },
    { keys: [...base, 'name'], subject: user.id },
  ];
}

function actorTargets(actor: Actor): Target[] {
  switch (actor.type) {
    case 'user':
      return userTargets(['actor', 'user'], actor.user);

    case 'api_key':
      return userTargets(['actor', 'issuedBy'], actor.issuedBy);

    case 'agent':
      return actor.onBehalfOf === null
        ? []
        : userTargets(['actor', 'onBehalfOf'], actor.onBehalfOf);

    case 'impersonation':
      return [
        ...userTargets(['actor', 'operator'], actor.operator),
        ...userTargets(['actor', 'subject'], actor.subject),
      ];

    default:
      return [];
  }
}

/** Targets with a value. Null and absent values are not encrypted: there is nothing to hide. */
export function presentTargets(body: Record<string, Json>, targets: Target[]): Target[] {
  return targets.filter((target) => getAt(body, target.keys) != null);
}

/** Encrypts each target in place, under its subject's key or the entry's own key. */
export async function encrypt(
  body: Record<string, Json>,
  targets: Target[],
  keys: KeySet,
): Promise<void> {
  const tenantId = body.tenantId as string;
  const eventId = body.id as string;

  async function encryptOne(target: Target): Promise<void> {
    const value = getAt(body, target.keys) as Json;
    const key = target.subject === null ? keys.entry : keys.subjects.get(target.subject);
    const context = { tenantId, eventId, path: jsonPointer(target.keys) };

    setAt(body, target.keys, await encryptValue(key!, value, context));
  }

  // Values at the same depth cannot contain each other, so each depth is encrypted at once.
  // Deeper ones go first, so a marker on a parent covers what is already encrypted.
  for (const depth of [...new Set(targets.map((target) => target.keys.length))]) {
    await Promise.all(targets.filter((target) => target.keys.length === depth).map(encryptOne));
  }
}
