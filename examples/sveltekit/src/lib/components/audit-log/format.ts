import type { Redacted, UserView } from 'auditeur';

export function isRedacted(value: unknown): value is Redacted {
  return typeof value === 'object' && value !== null && '$redacted' in value;
}

export function formatTime(iso: string, locale: string | undefined): string {
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'medium' }).format(
    new Date(iso),
  );
}

/** A user's name, else their email, else their id. */
export function userLabel(user: UserView): string {
  for (const value of [user.name, user.email]) {
    if (typeof value === 'string' && value !== '') return value;
  }

  return user.id;
}

/** One field's value on one side of a change: `before` or `after`. */
export function sideOf(side: unknown, field: string): unknown {
  if (typeof side !== 'object' || side === null) return undefined;

  return (side as Record<string, unknown>)[field];
}

/** A country code, such as `GH`, as its name in the locale: `Ghana`. Unknown codes stay codes. */
export function countryName(code: string, locale: string | undefined): string {
  try {
    return new Intl.DisplayNames(locale, { type: 'region' }).of(code) ?? code;
  } catch {
    return code;
  }
}

/** A JSON value as text: a string as it is, anything else as JSON. */
export function valueText(value: unknown): string {
  return typeof value === 'string' ? value : JSON.stringify(value);
}
