import type { AdapterHealth } from 'auditeur';
import { TABLES } from '~/sql/names.ts';
import { COLUMNS, INSERT_ONLY, SCHEMA_VERSION } from '~/sql/schema.ts';
import type { TableKey } from '~/sql/names.ts';
import type { Ctx } from './sql.ts';

const TRIGGERS = ['auditeur_insert_only', 'auditeur_no_truncate'];

/** The sealer's backlog, and anything wrong with the tables. */
export async function healthOf(ctx: Ctx): Promise<AdapterHealth> {
  const problems = await schemaProblems(ctx);

  if (problems.some((problem) => problem.startsWith(`${TABLES.pending} `))) {
    return { pending: 0, oldestPendingMs: null, problems };
  }

  const [row] = await ctx.exec.query(
    `select count(*)::text as pending,
  round(extract(epoch from clock_timestamp() - min(recorded_at)) * 1000)::bigint::text as oldest
from ${ctx.n.pending}`,
    [],
  );

  return {
    pending: Number(row!.pending),
    oldestPendingMs: row!.oldest === null ? null : Number(row!.oldest),
    problems,
  };
}

/**
 * Compares the database with what this package expects: every table and column it uses, the
 * insert-only triggers, and the schema version. Also flags an added `NOT NULL` column with no
 * default, which would make every insert fail.
 */
export async function schemaProblems(ctx: Ctx): Promise<string[]> {
  const keys = Object.keys(COLUMNS) as TableKey[];
  const columns = await ctx.exec.query(
    `select x.key, a.attname as name, format_type(a.atttypid, a.atttypmod) as type,
  a.attnotnull::text as not_null, (a.atthasdef or a.attgenerated <> '' or a.attidentity <> '')::text as has_default
from json_to_recordset($1::json) as x(key text, name text)
left join pg_attribute a on a.attrelid = to_regclass(x.name) and a.attnum > 0 and not a.attisdropped`,
    [JSON.stringify(keys.map((key) => ({ key, name: ctx.n[key] })))],
  );
  const problems: string[] = [];

  for (const key of keys) {
    problems.push(
      ...tableProblems(
        key,
        columns.filter((row) => row.key === key),
      ),
    );
  }

  if (problems.length > 0) return problems;

  return [...(await triggerProblems(ctx)), ...(await versionProblems(ctx))];
}

function tableProblems(key: TableKey, rows: { [column: string]: string | null }[]): string[] {
  const table = TABLES[key];

  if (rows.length === 1 && rows[0]!.name === null) {
    return [`${table} is missing: apply Auditeur's migrations`];
  }

  const problems: string[] = [];
  const found = new Map(rows.map((row) => [row.name!, row]));

  for (const column of COLUMNS[key]) {
    const row = found.get(column.name);

    if (row === undefined) {
      problems.push(`${table} has no ${column.name} column: apply Auditeur's migrations`);
    } else if (row.type !== column.type) {
      problems.push(`${table}.${column.name} is ${row.type}, not ${column.type}`);
    } else if (column.notNull && row.not_null !== 'true') {
      problems.push(`${table}.${column.name} allows null, but must not`);
    }
  }

  const known = new Set(COLUMNS[key].map((column) => column.name));

  for (const row of rows) {
    if (!known.has(row.name!) && row.not_null === 'true' && row.has_default !== 'true') {
      problems.push(
        `${table}.${row.name} is not Auditeur's: it is NOT NULL with no default, so every insert fails`,
      );
    }
  }

  return problems;
}

async function triggerProblems(ctx: Ctx): Promise<string[]> {
  const rows = await ctx.exec.query(
    `select x.key, t.tgname as name
from json_to_recordset($1::json) as x(key text, name text)
join pg_trigger t on t.tgrelid = to_regclass(x.name) and not t.tgisinternal`,
    [JSON.stringify(INSERT_ONLY.map((key) => ({ key, name: ctx.n[key] })))],
  );

  return INSERT_ONLY.flatMap((key) =>
    TRIGGERS.filter((trigger) => !rows.some((row) => row.key === key && row.name === trigger)).map(
      (trigger) =>
        `${TABLES[key]} has no ${trigger} trigger: apply Auditeur's triggers (auditeur generate)`,
    ),
  );
}

async function versionProblems(ctx: Ctx): Promise<string[]> {
  const [row] = await ctx.exec.query(
    `select value from ${ctx.n.meta} where key = 'schema_version'`,
    [],
  );
  const version = row === undefined ? null : Number(row.value);

  if (version === null) return [`${TABLES.meta} has no schema_version: apply Auditeur's triggers`];

  if (version < SCHEMA_VERSION) {
    return [
      `The tables are at schema version ${version}, this package needs ${SCHEMA_VERSION}: apply the new migrations`,
    ];
  }

  if (version > SCHEMA_VERSION) {
    return [
      `The tables are at schema version ${version}, newer than this package knows (${SCHEMA_VERSION}): upgrade @auditeur/postgres`,
    ];
  }

  return [];
}
