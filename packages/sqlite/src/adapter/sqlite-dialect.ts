import { markPurged, purgeCleanup, purgeListed, rowWriter, runScript, TABLES } from 'auditeur/sql';
import type { Ctx, FilterSql, Op, RowFormat, SqlDialect } from 'auditeur/sql';
import { QUERIES, timeOf } from '~/sql/queries.ts';
import { COLUMNS, SCHEMA_VERSION, triggersOf } from '~/sql/schema.ts';

const TIME = 'e.happened_at';

function listed(list: string): string {
  return `(select value from json_each(${list}))`;
}

/**
 * SQLite's `like` ignores the case of letters, so this compares the start of the column. The
 * pattern is always a prefix, with `%` at its end and a backslash before each special character.
 */
function startsWith(column: string, pattern: string): string {
  const prefix = `replace(rtrim(${pattern}, '%'), '\\', '')`;

  return `substr(${column}, 1, length(${prefix})) = ${prefix}`;
}

const FILTER: FilterSql = {
  time: TIME,
  country: 'e.country',
  timeParam: timeOf,
  olderThan: (time, id) => `(${TIME}, e.id) < (${time}, ${id})`,
  integerParam: (param) => `cast(${param} as integer)`,
  oneOf: (column, list) => `${column} in ${listed(list)}`,
  like: startsWith,
  likeOneOf: (column, list) =>
    `exists (select 1 from json_each(${list}) p where ${startsWith(column, 'p.value')})`,
  // ponytail: SQLite has no index for JSON lists, so this filter alone reads the tenant's entries.
  changedOneOf: (list) =>
    `exists (select 1 from json_each(e.changed_fields) c where c.value in ${listed(list)})`,
};

const FORMAT: RowFormat = {
  time: (iso) => iso,
  bytes: (bytes) => bytes.slice().buffer,
  hash: (hex) => hex,
  keep: () => 'on conflict do nothing',
};

function text(op: Op): string {
  return QUERIES[op.file](op.name, op.values);
}

/**
 * Locks that other databases take. A transaction that writes has all of SQLite to itself, and
 * one that read before another's commit cannot write any more, so none is needed here.
 */
const NO_LOCK = new Set([
  'keys.lock',
  'keys.lock_forgotten',
  'lifecycle.lock',
  'delivery.forward_lock',
]);

/** In the other journal modes a read blocks every write, and the other way around. */
async function journalProblems(ctx: Ctx): Promise<string[]> {
  // A hosted SQLite may refuse to say, and looks after this itself.
  const [row] = await ctx.exec.query('pragma journal_mode', []).catch(() => []);
  const mode = row?.journal_mode?.toLowerCase();

  if (mode !== 'delete' && mode !== 'truncate' && mode !== 'persist') return [];

  return [
    `The database is in ${mode} journal mode, where a read makes writes fail: run "pragma journal_mode = wal" once (auditeur migrate does)`,
  ];
}

export const SQLITE: SqlDialect = {
  filter: FILTER,
  text,
  run: (exec, op, params) =>
    NO_LOCK.has(`${op.file}.${op.name}`) ? Promise.resolve([]) : runScript(exec, text(op), params),
  deadlockCode: null,
  singleWriter: true,

  schema: {
    version: SCHEMA_VERSION,
    packageName: '@auditeur/sqlite',
    columns: COLUMNS,
    nameOf: (key) => TABLES[key],
    triggersOf,
  },

  problems: journalProblems,
  write: rowWriter(FORMAT),
  purge: purgeListed,
  dropPurged: markPurged,
  purgeCleanup,
};
