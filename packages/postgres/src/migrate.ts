import { namesFor } from './sql/names.ts';
import { MIGRATE } from './sql/query-files.ts';
import { statements } from './sql/render.ts';
import { MIGRATIONS } from './sql/schema.ts';
import type { PostgresDriver } from './executor.ts';
import type { SchemaOptions } from './sql/schema.ts';

export interface MigrateOptions extends SchemaOptions {
  /** The Postgres schema for the tables, created if missing. Defaults to the `search_path`. */
  schema?: string;
}

export interface MigrateResult {
  /** The schema version before, `0` for an empty database. */
  from: number;
  to: number;
}

/**
 * Applies the migrations the database does not have yet, in one transaction, under an
 * advisory lock so two deploys cannot apply them at once. For apps without a migrator.
 */
export function migrate(
  driver: PostgresDriver<unknown>,
  options: MigrateOptions = {},
): Promise<MigrateResult> {
  const names = namesFor(options.schema ?? null);

  return driver.transaction(async (exec) => {
    await exec.query(MIGRATE(names, 'lock'), []);

    if (names.schema !== null) {
      await exec.query(MIGRATE(names, 'create_schema', { schema: names.schema }), []);
    }

    const [meta] = await exec.query(MIGRATE(names, 'table_exists'), [names.meta]);
    let from = 0;

    if (meta?.found !== null && meta?.found !== undefined) {
      const [row] = await exec.query(MIGRATE(names, 'version'), []);

      from = Number(row?.value ?? 0);
    }

    const pending = MIGRATIONS.filter((migration) => migration.version > from);

    for (const migration of pending) {
      const sql = `${migration.tables(names, options)}\n${migration.extras(names, options)}`;

      for (const statement of statements(sql)) await exec.query(statement, []);

      await exec.query(MIGRATE(names, 'set_version'), [String(migration.version)]);
    }

    return { from, to: pending.at(-1)?.version ?? from };
  });
}
