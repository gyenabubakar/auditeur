import { AuditConfigError } from '~/errors.ts';
import { statements } from './render.ts';
import { TABLES, tablesOf } from './tables.ts';
import type { SqlExecutor } from './executor.ts';
import type { StorageSide } from './tables.ts';

/** The options of a schema that has no partitions, roles or schema name. */
export interface SchemaOptions {
  /** With split storage, which database these tables are for. */
  storage?: StorageSide | null;
}

export interface Migration {
  version: number;
  name: string;
  /** Tables, triggers and the schema version. Every statement can run again. */
  sql(options?: SchemaOptions): string;
}

export interface MigrateResult {
  /** The schema version before, `0` for an empty database. */
  from: number;
  to: number;
}

const BREAKPOINT = '\n--> statement-breakpoint\n';

/** The table a statement creates, or adds an index to. */
const TABLE =
  /^create (?:table if not exists (\w+)|(?:unique )?index if not exists \w+\s+on (\w+))/m;

interface MigrationParts {
  /** Tables and indexes. */
  tables: string;
  /** Triggers, and the rows of `auditeur_meta`. */
  extras: string;
}

/**
 * A migration's SQL for one database: with split storage, only its own tables. The app
 * database has no insert-only tables and no purge, so of the extras it gets only the rows of
 * `auditeur_meta`.
 */
export function migrationSql(storage: StorageSide | null, parts: MigrationParts): string {
  if (storage === null) return `${parts.tables}${BREAKPOINT}${parts.extras}`;

  const own = tablesOf(storage);
  const left = new Set<string>(
    tablesOf(null)
      .filter((key) => !own.includes(key))
      .map((key) => TABLES[key]),
  );

  const tables = statements(parts.tables).filter((statement) => {
    const [, table, indexed] = TABLE.exec(statement) ?? [];

    return !left.has(table ?? indexed ?? '');
  });

  const extras = statements(parts.extras).filter(
    (statement) => storage === 'log' || /^insert .*into auditeur_meta /m.test(statement),
  );

  return `${[...tables, ...extras].join(BREAKPOINT)}\n`;
}

export function checkStorage(options: SchemaOptions): StorageSide | null {
  const { storage = null } = options;

  if (storage !== null && storage !== 'app' && storage !== 'log') {
    throw new AuditConfigError(`storage must be app or log, not "${String(storage)}"`);
  }

  return storage;
}

interface Pending {
  migrations: readonly Migration[];
  options: SchemaOptions;
  /** The package's `table_exists` and `version` queries. */
  query(name: 'table_exists' | 'version'): string;
  run?(exec: SqlExecutor, statement: string): Promise<unknown>;
}

/** Applies the migrations the database does not have yet. The caller holds a lock. */
export async function applyMigrations(exec: SqlExecutor, plan: Pending): Promise<MigrateResult> {
  const run = plan.run ?? ((on, statement) => on.query(statement, []));
  const [meta] = await exec.query(plan.query('table_exists'), []);
  const [row] = meta === undefined ? [] : await exec.query(plan.query('version'), []);
  const from = Number(row?.value ?? 0);
  const pending = plan.migrations.filter((migration) => migration.version > from);

  for (const migration of pending) {
    for (const statement of statements(migration.sql(plan.options))) await run(exec, statement);
  }

  return { from, to: pending.at(-1)?.version ?? from };
}
