import { identifier, isPlainObject, wellFormed } from '~/data.ts';
import { AuditValidationError } from '~/errors.ts';

export function missing(message: string): never {
  throw new AuditValidationError(message);
}

export type Ref = Record<string, unknown> & { id: string };

/** A user, target or key reference: an object with a non-empty `id` and string fields. */
export function refOf(value: unknown, where: string): Ref {
  if (!isPlainObject(value) || typeof value.id !== 'string' || value.id === '') {
    missing(`${where} must be an object with a non-empty id`);
  }

  identifier(value.id, `${where}.id`);

  for (const key of ['email', 'name', 'prefix']) optionalText(value[key], `${where}.${key}`);

  return value as Ref;
}

/** A string, `null` or absent. Anything else is rejected, never turned into `null`. */
export function optionalText(value: unknown, where: string): string | null {
  if (value === undefined || value === null) return null;

  if (typeof value !== 'string') missing(`${where} must be a string or null`);

  return wellFormed(value, where);
}
