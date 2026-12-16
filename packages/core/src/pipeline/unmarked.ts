import type { Json } from '~/canonicalize.ts';
import type { Prepared } from './types.ts';

/** A prepared entry, or an entry as read back: its event and its plain values. */
export type UnmarkedInput = Pick<Prepared, 'event'> & {
  changes: { before?: unknown; after?: unknown } | null;
  metadata: unknown;
};

const LOOKS_LIKE: Array<[string, RegExp]> = [
  ['an email', /^[^\s@]+@[^\s@]+\.[^\s@]+$/],
  ['an IP address', /^(\d{1,3}\.){3}\d{1,3}$|^[0-9a-f]{0,4}(:[0-9a-f]{0,4}){2,7}$/i],
  [
    'a token or key',
    /^(sk|pk|rk|ghp|gho|xox[abp]|AKIA)[-_]?[A-Za-z0-9]{12,}|^eyJ[A-Za-z0-9_-]{10,}\.|^[A-Za-z0-9+/_-]{40,}={0,2}$/,
  ],
];

/**
 * Fields of `changes` and `metadata` holding a string that looks like personal data or a
 * secret, with no privacy marker: stored in clear, where erasure cannot reach it. A guess, so
 * only a dev-mode warning.
 */
export function unmarkedFields(prepared: UnmarkedInput): string[] {
  const { privacy } = prepared.event.options;
  const found: string[] = [];

  function marked(path: string[]): boolean {
    return path.some((_, end) => `${path.slice(0, end + 1).join('.')}` in privacy);
  }

  function walk(value: Json | undefined, path: string[]): void {
    if (marked(path)) return;

    if (typeof value === 'string') {
      const kind = LOOKS_LIKE.find((entry) => entry[1].test(value));

      if (kind !== undefined) found.push(`${path.join('.')} looks like ${kind[0]}`);
    } else if (Array.isArray(value)) {
      for (const item of value) walk(item, path);
    } else if (typeof value === 'object' && value !== null) {
      for (const [key, item] of Object.entries(value)) walk(item, [...path, key]);
    }
  }

  const changes = prepared.changes;

  for (const side of [changes?.before, changes?.after]) {
    for (const [key, value] of Object.entries(side ?? {})) walk(value as Json, ['changes', key]);
  }

  walk(prepared.metadata as Json, ['metadata']);

  return [...new Set(found)];
}
