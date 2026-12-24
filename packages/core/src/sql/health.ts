import type { AdapterHealth } from '~/adapter.ts';
import { HEALTH } from './dialect.ts';
import { INSERT_ONLY, TABLES, tablesOf } from './tables.ts';
import type { Ctx } from './dialect.ts';
import type { Row } from './executor.ts';
import type { StorageSide, TableKey } from './tables.ts';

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

  const [row] = await ctx.run(HEALTH('backlog'), []);

  return {
    pending: Number(row!.pending),
    oldestPendingMs: row!.oldest === null ? null : Number(row!.oldest),
    problems,
  };
}

/**
 * Compares the database with what the package expects: every table and column it uses, the
 * insert-only triggers, and the schema version. Also flags an added `NOT NULL` column with no
 * default, which would make every insert fail. With split storage, only the tables of its side.
 */
export async function checkSchema(ctx: Ctx): Promise<SchemaCheck> {
  const settings = (await ctx.dialect.problems?.(ctx)) ?? [];
  const storage = await storageOf(ctx);
  const keys = tablesOf(storage);
  const columns = await ctx.run(HEALTH('columns'), [named(ctx, keys)]);
  const problems = keys.flatMap((key) =>
    tableProblems(
      ctx,
      key,
      columns.filter((row) => row.key === key),
    ),
  );

  if (problems.length > 0) return { storage, problems: [...settings, ...problems] };

  const guarded = [...INSERT_ONLY, 'holds' as const].filter((key) => keys.includes(key));

  return {
    storage,
    problems: [
      ...settings,
      ...(await triggerProblems(ctx, guarded)),
      ...(await versionProblems(ctx)),
    ],
  };
}

function named(ctx: Ctx, keys: readonly TableKey[]): string {
  return JSON.stringify(keys.map((key) => ({ key, name: ctx.dialect.schema.nameOf(key) })));
}

async function storageOf(ctx: Ctx): Promise<StorageSide | null> {
  const [meta] = await ctx.run(HEALTH('meta_exists'), [ctx.dialect.schema.nameOf('meta')]);

  if (meta?.found === null || meta?.found === undefined) return null;

  const [row] = await ctx.run(HEALTH('storage'), []);
  const value = row?.value;

  return value === 'app' || value === 'log' ? value : null;
}

function tableProblems(ctx: Ctx, key: TableKey, rows: Row[]): string[] {
  const table = TABLES[key];

  if (rows.length === 0 || (rows.length === 1 && rows[0]!.name === null)) {
    return [`${table} is missing: apply Auditeur's migrations`];
  }

  const columns = ctx.dialect.schema.columns[key];
  const problems: string[] = [];
  const found = new Map(rows.map((row) => [row.name!, row]));

  for (const column of columns) {
    const row = found.get(column.name);

    if (row === undefined) {
      problems.push(`${table} has no ${column.name} column: apply Auditeur's migrations`);
    } else if (row.type !== column.type) {
      problems.push(`${table}.${column.name} is ${row.type}, not ${column.type}`);
    } else if (column.notNull && row.not_null !== 'true') {
      problems.push(`${table}.${column.name} allows null, but must not`);
    }
  }

  const known = new Set(columns.map((column) => column.name));

  for (const row of rows) {
    if (!known.has(row.name!) && row.not_null === 'true' && row.has_default !== 'true') {
      problems.push(
        `${table}.${row.name} is not Auditeur's: it is NOT NULL with no default, so every insert fails`,
      );
    }
  }

  return problems;
}

async function triggerProblems(ctx: Ctx, guarded: readonly TableKey[]): Promise<string[]> {
  if (guarded.length === 0) return [];

  const rows = await ctx.run(HEALTH('triggers'), [named(ctx, guarded)]);

  return guarded.flatMap((key) =>
    ctx.dialect.schema
      .triggersOf(key)
      .filter((trigger) => !rows.some((row) => row.key === key && row.name === trigger))
      .map(
        (trigger) =>
          `${TABLES[key]} has no ${trigger} trigger: apply Auditeur's triggers (auditeur generate)`,
      ),
  );
}

async function versionProblems(ctx: Ctx): Promise<string[]> {
  const { version: expected, packageName } = ctx.dialect.schema;
  const [row] = await ctx.run(HEALTH('schema_version'), []);
  const version = row === undefined ? null : Number(row.value);

  if (version === null) return [`${TABLES.meta} has no schema_version: apply Auditeur's triggers`];

  if (version < expected) {
    return [
      `The tables are at schema version ${version}, this package needs ${expected}: apply the new migrations`,
    ];
  }

  if (version > expected) {
    return [
      `The tables are at schema version ${version}, newer than this package knows (${expected}): upgrade ${packageName}`,
    ];
  }

  return [];
}
