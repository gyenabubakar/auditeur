import { queries } from 'auditeur/sql';
import type { Op } from 'auditeur/sql';
import delivery from './queries/delivery.sql?raw';
import health from './queries/health.sql?raw';
import integrity from './queries/integrity.sql?raw';
import keys from './queries/keys.sql?raw';
import lifecycle from './queries/lifecycle.sql?raw';
import migrate from './queries/migrate.sql?raw';
import read from './queries/read.sql?raw';
import seal from './queries/seal.sql?raw';
import write from './queries/write.sql?raw';

/**
 * Short forms the query files use:
 * - `now()`: the time now, as `2026-01-31T10:00:00.000Z`.
 * - `at($1)`: a time in any ISO form, as such a text.
 */
function expand(file: string): string {
  return file
    .replaceAll(/\bnow\(\)/g, () => `strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`)
    .replaceAll(/\bat\((\$\d+)\)/g, (_match, param: string) => timeOf(param));
}

export function timeOf(param: string): string {
  return `strftime('%Y-%m-%dT%H:%M:%fZ', ${param})`;
}

const NAMES = {};

function load(file: string): (name: string, values?: Record<string, string>) => string {
  const book = queries(expand(file), () => ({}));

  return (name, values) => book(NAMES, name, values);
}

/** The adapter's queries, by file. Each renders a named query. */
export const QUERIES: Record<Op['file'], ReturnType<typeof load>> = {
  delivery: load(delivery),
  health: load(health),
  integrity: load(integrity),
  keys: load(keys),
  lifecycle: load(lifecycle),
  read: load(read),
  seal: load(seal),
  write: load(write),
};

export const MIGRATE = load(migrate);
