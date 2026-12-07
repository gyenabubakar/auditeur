import type { Json } from '../canonicalize.ts';

/**
 * Whose key encrypts a `pii` value. A function receives the entry's tenant, actor, target
 * and affected user, and returns the subject's id.
 */
export type PiiSubject = 'actor' | 'affectedUser' | 'target' | ((entry: SubjectSource) => string);

export interface SubjectSource {
  tenantId: string;
  actorSubjectId: string | null;
  affectedUserId: string | null;
  targetId: string | null;
}

/** `drop` stores nothing, `fingerprint` a keyed hash, and a function its own text. */
export type SecretMask = 'drop' | 'fingerprint' | ((value: Json) => string);

export interface PiiMarker {
  readonly kind: 'pii';
  readonly subject: PiiSubject;
}

export interface SensitiveMarker {
  readonly kind: 'sensitive';
}

export interface SecretMarker {
  readonly kind: 'secret';
  readonly mask: SecretMask;
}

export type PrivacyMarker = PiiMarker | SensitiveMarker | SecretMarker;

export interface SecretOptions {
  mask?: SecretMask;
}

/** Personal data: encrypted under the subject's key, and unreadable once they are erased. */
export function pii(subject: PiiSubject): PiiMarker {
  return { kind: 'pii', subject };
}

/** Encrypted under the entry's own key, so it can be redacted entry by entry. */
export function sensitive(): SensitiveMarker {
  return { kind: 'sensitive' };
}

/** Never stored. Replaced before the entry is encoded. The default mask is `drop`. */
export function secret(options: SecretOptions = {}): SecretMarker {
  return { kind: 'secret', mask: options.mask ?? 'drop' };
}
