import { AuditAdapterError } from 'auditeur';
import { sql } from 'drizzle-orm';
import type { SqlDriver, SqlExecutor } from 'auditeur/sql';
import type { AnyRelations, SQL } from 'drizzle-orm';
import type { MySql2Database } from 'drizzle-orm/mysql2';
import { mysqlAdapter } from '~/adapter/mysql-adapter.ts';
import { rowsOf } from '~/mysql2/rows.ts';
import type { MysqlAdapter, MysqlAdapterOptions } from '~/adapter/mysql-adapter.ts';
import type { Mysql2Result } from '~/mysql2/rows.ts';

/** The transaction type of a Drizzle database. It carries the app's relations. */
export type DrizzleTx<Db extends MySql2Database<AnyRelations>> = Parameters<
  Parameters<Db['transaction']>[0]
>[0];

interface Executes {
  execute(query: SQL): PromiseLike<unknown>;
}

/**
 * The adapter on Drizzle's mysql2 driver (`drizzle-orm/mysql2`). Pass the `tx` of
 * `db.transaction()`:
 *
 * ```ts
 * await db.transaction(async (tx) => {
 *   await audit.log.MemberRoleUpdated({ tx, ... });
 * });
 * ```
 */
export function drizzleAdapter<Db extends MySql2Database<AnyRelations>>(
  db: Db,
  options: MysqlAdapterOptions = {},
): MysqlAdapter<DrizzleTx<Db>> {
  return mysqlAdapter(drizzleDriver(db), options);
}

/** The driver the adapter and `migrate()` run on. */
export function drizzleDriver<Db extends MySql2Database<AnyRelations>>(
  db: Db,
): SqlDriver<DrizzleTx<Db>> {
  return {
    pool: executorOf(db as unknown as Executes),

    inTransaction(tx) {
      const given = tx as { execute?: unknown; rollback?: unknown } | null;

      // Only a transaction has `rollback`: on `db`, each statement could take another connection.
      if (typeof given?.execute !== 'function' || typeof given.rollback !== 'function') {
        throw new AuditAdapterError('tx must be the transaction of db.transaction()');
      }

      return executorOf(tx as unknown as Executes);
    },

    transaction: (fn) =>
      db.transaction((tx) => fn(executorOf(tx as unknown as Executes)), {
        isolationLevel: 'read committed',
      }),
  };
}

function executorOf(target: Executes): SqlExecutor {
  return {
    async query(text, params) {
      try {
        const [result] = (await target.execute(toSql(text, params))) as [Mysql2Result];

        return rowsOf(result);
      } catch (error) {
        // Drizzle wraps MySQL's error, whose code says what went wrong.
        throw (error as Error).cause ?? error;
      }
    },
  };
}

/** Turns SQL with `?` into Drizzle's `sql`, each parameter sent as a parameter. */
function toSql(text: string, params: readonly unknown[]): SQL {
  if (params.length === 0) return sql.raw(text);

  const parts = text.split('?');

  return sql.join(
    parts.flatMap((part, i) => {
      if (i === parts.length - 1) return [sql.raw(part)];

      // Drizzle puts the values into the text, where MySQL refuses `limit '10'`.
      const value = /\blimit\s+$/i.test(part) ? Number(params[i]) : params[i];

      return [sql.raw(part), sql`${value}`];
    }),
  );
}
