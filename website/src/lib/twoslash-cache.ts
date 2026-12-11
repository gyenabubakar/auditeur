import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { removeTwoslashNotations } from 'twoslash/fallback';

/**
 * What the page needs from type-checking one ```ts twoslash block. scripts/check-code.ts makes these with the
 * TypeScript compiler and saves them in twoslash-cache.json; rendering only reads them and never compiles.
 */
export interface TwoslashEntry {
  /** The code to show: hidden setup, other files and directive comments removed. */
  code: string;
  /** `// ^?` boxes: the type of the identifier above the caret. */
  queries: { line: number; character: number; text: string }[];
  /** Compiler errors the block expects with `// @errors:`. */
  errors: { line: number; character: number; text: string; code: string | number }[];
}

export const CACHE_FILE = new URL('./twoslash-cache.json', import.meta.url);

export function twoslashKey(lang: string, source: string) {
  return createHash('sha256').update(`${lang}\0${source}`).digest('hex').slice(0, 16);
}

/**
 * The code a block shows when it has no cache entry yet: the last `// @filename:` file, without the hidden part
 * above `// ---cut---` and without directive comments, as twoslash shows it.
 */
export function codeWithoutTypes(source: string) {
  const files = source.split(/^\/\/\s*@filename:.*$/m);

  return removeTwoslashNotations(files[files.length - 1]!.replace(/^\n/, ''));
}

let cache: { modified: number; entries: Record<string, TwoslashEntry> } | undefined;

export function readCache(): Record<string, TwoslashEntry> {
  let modified: number;

  try {
    modified = statSync(CACHE_FILE).mtimeMs;
  } catch {
    return {};
  }

  if (cache?.modified !== modified) {
    cache = { modified, entries: JSON.parse(readFileSync(CACHE_FILE, 'utf8')) };
  }

  return cache.entries;
}
