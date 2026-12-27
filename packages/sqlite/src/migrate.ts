import { applyMigrations } from 'auditeur/sql';
import type { MigrateResult, SchemaOptions, SqlDriver } from 'auditeur/sql';
import { MIGRATE } from './sql/queries.ts';
import { MIGRATIONS } from './sql/schema.ts';

/**
 * Applies the migrations the database does not have yet, all or none, in a transaction, so two
 * deploys cannot apply them at once. For apps without a migrator. Puts a database file in WAL
 * mode, where reads and a write do not block each other; the file stays in it.
 */
export async function migrate(
  driver: SqlDriver<unknown>,
  options: SchemaOptions = {},
): Promise<MigrateResult> {
  await driver.pool.query('pragma journal_mode = wal', []).catch((error: unknown) => {
    if ((error as { code?: string }).code === 'SQLITE_BUSY') throw error;

    // A hosted SQLite may refuse it, and looks after this itself. health() reports the rest.
  });

  return driver.transaction((exec) =>
    applyMigrations(exec, { migrations: MIGRATIONS, options, query: MIGRATE }),
  );
}
