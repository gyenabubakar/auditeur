import type { AdapterHealth } from 'auditeur';
import { TABLES } from '~/sql/names.ts';
import { HEALTH } from '~/sql/query-files.ts';
import { COLUMNS, INSERT_ONLY, SCHEMA_VERSION, tablesOf } from '~/sql/schema.ts';
import type { TableKey } from '~/sql/names.ts';
import type { StorageSide } from '~/sql/schema.ts';
import type { Ctx } from './sql.ts';

const TRIGGERS = ['auditeur_insert_only', 'auditeur_no_truncate'];

/** What the database holds, and what is wrong with its tables. */
export interface SchemaCheck {
  /** With split storage, which database this is. `null`: it holds everything. */
  storage: StorageSide | null;
  problems: string[];
}

/** The sealer's backlog, and anything wrong with the tables. */
export async function healthOf(ctx: Ctx): Promise<AdapterHealth> {
  const { storage, problems } = await checkSchema(ctx);

  // The app database of split storage seals nothing.
  if (storage === 'app' || problems.some((problem) => problem.startsWith(`${TABLES.pending} `))) {
    return { pending: 0, oldestPendingMs: null, problems };
  }

  const [row] = await ctx.exec.query(HEALTH(ctx.n, 'backlog'), []);

  return {
    pending: Number(row!.pending),
    oldestPendingMs: row!.oldest === null ? null : Number(row!.oldest),
    problems,
  };
}

/**
 * Compares the database with what this package expects: every table and column it uses, the
 * insert-only triggers, and the schema version. Also flags an added `NOT NULL` column with no
 * default, which would make every insert fail. With split storage, only the tables of its side.
 */
export async function checkSchema(ctx: Ctx): Promise<SchemaCheck> {
  const storage = await storageOf(ctx);
  const keys = tablesOf(storage);
  const columns = await ctx.exec.query(HEALTH(ctx.n, 'columns'), [
    JSON.stringify(keys.map((key) => ({ key, name: ctx.n[key] }))),
  ]);
  const problems: string[] = [];

  for (const key of keys) {
    problems.push(
      ...tableProblems(
        key,
        columns.filter((row) => row.key === key),
      ),
    );
  }

  if (problems.length > 0) return { storage, problems };

  const insertOnly = INSERT_ONLY.filter((key) => keys.includes(key));

  return {
    storage,
    problems: [...(await triggerProblems(ctx, insertOnly)), ...(await versionProblems(ctx))],
  };
}

async function storageOf(ctx: Ctx): Promise<StorageSide | null> {
  const [meta] = await ctx.exec.query(HEALTH(ctx.n, 'meta_exists'), [ctx.n.meta]);

  if (meta?.found === null || meta?.found === undefined) return null;

  const [row] = await ctx.exec.query(HEALTH(ctx.n, 'storage'), []);
  const value = row?.value;

  return value === 'app' || value === 'log' ? value : null;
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

async function triggerProblems(ctx: Ctx, insertOnly: readonly TableKey[]): Promise<string[]> {
  if (insertOnly.length === 0) return [];

  const rows = await ctx.exec.query(HEALTH(ctx.n, 'triggers'), [
    JSON.stringify(insertOnly.map((key) => ({ key, name: ctx.n[key] }))),
  ]);

  return insertOnly.flatMap((key) =>
    TRIGGERS.filter((trigger) => !rows.some((row) => row.key === key && row.name === trigger)).map(
      (trigger) =>
        `${TABLES[key]} has no ${trigger} trigger: apply Auditeur's triggers (auditeur generate)`,
    ),
  );
}

async function versionProblems(ctx: Ctx): Promise<string[]> {
  const [row] = await ctx.exec.query(HEALTH(ctx.n, 'schema_version'), []);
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
