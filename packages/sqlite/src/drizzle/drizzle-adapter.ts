import { AuditAdapterError, AuditConfigError } from 'auditeur';
import { sql } from 'drizzle-orm';
import type { Client, ResultSet } from '@libsql/client';
import type { SqlDriver, SqlExecutor } from 'auditeur/sql';
import type { AnyRelations, SQL } from 'drizzle-orm';
import type { LibSQLDatabase } from 'drizzle-orm/libsql';
import { sqliteAdapter } from '~/adapter/sqlite-adapter.ts';
import { executorOf, libsqlDriver } from '~/libsql/libsql-adapter.ts';
import type { SqliteAdapter, SqliteAdapterOptions } from '~/adapter/sqlite-adapter.ts';

/** The transaction type of a Drizzle database. It carries the app's relations. */
export type DrizzleTx<Db extends LibSQLDatabase<AnyRelations>> = Parameters<
  Parameters<Db['transaction']>[0]
>[0];

/**
 * The adapter on Drizzle's libSQL driver (`drizzle-orm/libsql`). Pass the `tx` of
 * `db.transaction()`:
 *
 * ```ts
 * await db.transaction(async (tx) => {
 *   await audit.log.MemberRoleUpdated({ tx, ... });
 * });
 * ```
 */
export function drizzleAdapter<Db extends LibSQLDatabase<AnyRelations>>(
  db: Db,
  options: SqliteAdapterOptions = {},
): SqliteAdapter<DrizzleTx<Db>> {
  return sqliteAdapter(drizzleDriver(db), options);
}

/** The driver the adapter and `migrate()` run on. */
export function drizzleDriver<Db extends LibSQLDatabase<AnyRelations>>(
  db: Db,
): SqlDriver<DrizzleTx<Db>> {
  const client = (db as { $client?: Client }).$client;

  if (typeof client?.transaction !== 'function') {
    throw new AuditConfigError("db must be a database of drizzle() from 'drizzle-orm/libsql'");
  }

  // Auditeur's own work runs on the client, which waits while another transaction is writing.
  const { pool, transaction } = libsqlDriver(client);

  return {
    pool,
    transaction,

    inTransaction(tx) {
      const given = tx as { run?: unknown; rollback?: unknown } | null;

      // Only a transaction has `rollback`: `db` would run each statement on its own.
      if (typeof given?.run !== 'function' || typeof given.rollback !== 'function') {
        throw new AuditAdapterError('tx must be the transaction of db.transaction()');
      }

      return inDrizzle(tx as unknown as Runs);
    },
  };
}

interface Runs {
  run(query: SQL): PromiseLike<ResultSet>;
}

function inDrizzle(tx: Runs): SqlExecutor {
  return executorOf(async (statement) => {
    const { sql: text, args } = statement as { sql: string; args: unknown[] };

    try {
      return await tx.run(toSql(text, args));
    } catch (error) {
      // Drizzle wraps SQLite's error, whose code says what went wrong.
      throw (error as Error).cause ?? error;
    }
  });
}

/** Turns SQL with `?` into Drizzle's `sql`, each parameter sent as a parameter. */
function toSql(text: string, params: readonly unknown[]): SQL {
  const [first, ...rest] = text.split('?');

  return sql.join([
    sql.raw(first!),
    ...rest.flatMap((part, i) => [sql`${params[i]}`, sql.raw(part)]),
  ]);
}
