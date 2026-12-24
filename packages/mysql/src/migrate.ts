import { AuditConfigError } from 'auditeur';
import { applyMigrations } from 'auditeur/sql';
import type { MigrateResult, SchemaOptions, SqlDriver, SqlExecutor } from 'auditeur/sql';
import { MIGRATE } from './sql/queries.ts';
import { MIGRATIONS } from './sql/schema.ts';

/**
 * Applies the migrations the database does not have yet, under a lock so two deploys cannot
 * apply them at once. For apps without a migrator. MySQL commits after each table it creates,
 * so a migration that fails halfway leaves what it made: run it again, and it goes on.
 */
export function migrate(
  driver: SqlDriver<unknown>,
  options: SchemaOptions = {},
): Promise<MigrateResult> {
  return driver.transaction(async (exec) => {
    const [lock] = await exec.query(MIGRATE('lock'), []);

    try {
      if (/mariadb/i.test(lock?.version ?? '')) {
        throw new AuditConfigError('@auditeur/mysql needs MySQL 8.0.19 or later, not MariaDB');
      }

      if (lock?.locked === null || lock?.locked === undefined) {
        throw new AuditConfigError('The connection has no database: put its name in the URL');
      }

      if (lock.locked !== '1') {
        throw new AuditConfigError('Another migration of this database is still running');
      }

      return await applyMigrations(exec, { migrations: MIGRATIONS, options, query: MIGRATE, run });
    } finally {
      // The lock is the connection's: if this fails, the connection is lost, and the lock too.
      await exec.query(MIGRATE('unlock'), []).catch(() => undefined);
    }
  });
}

async function run(exec: SqlExecutor, statement: string): Promise<void> {
  try {
    await exec.query(statement, []);
  } catch (error) {
    if ((error as { code?: string }).code !== 'ER_BINLOG_CREATE_ROUTINE_NEED_SUPER') throw error;

    throw new AuditConfigError(
      'MySQL refused to create a trigger, because the server keeps a binary log and the user has no SUPER right. Set log_bin_trust_function_creators = 1 on the server, or migrate as an admin user, then run this again.',
      { cause: error },
    );
  }
}
