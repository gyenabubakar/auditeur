import { namesFor } from './sql/names.ts';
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
    await exec.query(`select pg_advisory_xact_lock(hashtext('auditeur_migrate'))::text`, []);

    if (names.schema !== null) await exec.query(`create schema if not exists ${names.schema}`, []);

    const [meta] = await exec.query(`select to_regclass($1)::text as found`, [names.meta]);
    let from = 0;

    if (meta?.found !== null && meta?.found !== undefined) {
      const [row] = await exec.query(
        `select value from ${names.meta} where key = 'schema_version'`,
        [],
      );

      from = Number(row?.value ?? 0);
    }

    const pending = MIGRATIONS.filter((migration) => migration.version > from);

    for (const migration of pending) {
      await exec.query(migration.tables(names, options), []);
      await exec.query(migration.extras(names, options), []);
      await exec.query(`update ${names.meta} set value = $1 where key = 'schema_version'`, [
        String(migration.version),
      ]);
    }

    return { from, to: pending.at(-1)?.version ?? from };
  });
}
