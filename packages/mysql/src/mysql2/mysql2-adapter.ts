import { AuditAdapterError } from 'auditeur';
import type { SqlDriver, SqlExecutor } from 'auditeur/sql';
import type { Connection, Pool, QueryOptions } from 'mysql2/promise';
import { mysqlAdapter } from '~/adapter/mysql-adapter.ts';
import type { MysqlAdapter, MysqlAdapterOptions } from '~/adapter/mysql-adapter.ts';
import { rowsOf } from './rows.ts';
import type { Mysql2Result } from './rows.ts';

/**
 * The adapter on mysql2's promise API. Pass the connection of your transaction as `tx`:
 *
 * ```ts
 * const connection = await pool.getConnection();
 * await connection.beginTransaction();
 * await audit.log.MemberRoleUpdated({ tx: connection, ... });
 * await connection.commit();
 * ```
 */
export function mysql2Adapter(
  pool: Pool,
  options: MysqlAdapterOptions = {},
): MysqlAdapter<Connection> {
  return mysqlAdapter(mysql2Driver(pool), options);
}

/** The driver the adapter and `migrate()` run on. */
export function mysql2Driver(pool: Pool): SqlDriver<Connection> {
  if (typeof (pool as { promise?: unknown }).promise === 'function') {
    throw new AuditAdapterError(
      "The pool must come from createPool of 'mysql2/promise', not of 'mysql2'",
    );
  }

  return {
    pool: executorOf(pool),

    inTransaction(tx) {
      const given = tx as { execute?: unknown; getConnection?: unknown; promise?: unknown } | null;

      if (
        typeof given?.execute !== 'function' ||
        typeof given.getConnection === 'function' ||
        typeof given.promise === 'function'
      ) {
        throw new AuditAdapterError(
          "tx must be a connection of a 'mysql2/promise' pool, from pool.getConnection()",
        );
      }

      return executorOf(tx);
    },

    async transaction(fn) {
      const connection = await pool.getConnection();
      let broken = false;

      try {
        // Each statement sees what others committed before it, and a search locks no gaps. It
        // is for the next transaction only, so the app gets its connection back unchanged.
        await connection.query('set transaction isolation level read committed');
        await connection.query('start transaction');

        const result = await fn(executorOf(connection));

        await connection.query('commit');

        return result;
      } catch (error) {
        await connection.query('rollback').catch(() => {
          broken = true;
        });

        throw error;
      } finally {
        if (broken) connection.destroy();
        else connection.release();
      }
    },
  };
}

function executorOf(target: Pool | Connection): SqlExecutor {
  return {
    async query(sql, params) {
      // The pool's own options could change the shape of the rows.
      const options: QueryOptions = {
        sql,
        rowsAsArray: false,
        nestTables: false,
        namedPlaceholders: false,
        typeCast: true,
      };

      // Some statements, such as `create trigger`, cannot be prepared: with no parameters, none is.
      const run =
        params.length === 0 ? target.query(options) : target.execute(options, params as string[]);
      const [result] = await run;

      return rowsOf(result as Mysql2Result);
    },
  };
}
