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

/** A JSON value as text: a string as it is, anything else as JSON. */
export function valueText(value: unknown): string {
  return typeof value === 'string' ? value : JSON.stringify(value);
}
