import { queries } from 'auditeur/sql';
import type { Op, Queries } from 'auditeur/sql';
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
 * - `iso(x)`: a time column as `2026-01-31T10:00:00.000Z`.
 * - `at($1)`: such a text as a time.
 * - `texts($1)`: a JSON list of texts, as a table with a `value` column.
 * - `bin(48)`: a text type with the tables' collation, for the columns of `json_table`.
 */
function expand(file: string): string {
  return file
    .replaceAll(
      /\biso\(((?:[^()]|\([^()]*\))+)\)/g,
      (_match, expression: string) => `concat(replace(cast(${expression} as char), ' ', 'T'), 'Z')`,
    )
    .replaceAll(/\bat\((\$\d+)\)/g, (_match, param: string) => timeOf(param))
    .replaceAll(/\btexts\((\$\d+)\)/g, (_match, param: string) => textsOf(param))
    .replaceAll(/\bbin\((\d+)\)/g, 'varchar($1) character set utf8mb4 collate utf8mb4_0900_bin');
}

export function timeOf(param: string): string {
  return `cast(trim(trailing 'Z' from ${param}) as datetime(3))`;
}

export function textsOf(param: string): string {
  return `json_table(${param}, '$[*]' columns (value varchar(768) character set utf8mb4 collate utf8mb4_0900_bin path '$'))`;
}

const NAMES = {};

function load(file: string): (name: string, values?: Record<string, string>) => string {
  const book: Queries<object> = queries(expand(file), () => ({}));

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
