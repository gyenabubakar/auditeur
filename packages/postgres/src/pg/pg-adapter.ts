import { AuditAdapterError } from 'auditeur';
import type { ClientBase, Pool } from 'pg';
import { postgresAdapter } from '~/adapter/postgres-adapter.ts';
import type { PostgresAdapter, PostgresAdapterOptions } from '~/adapter/postgres-adapter.ts';
import type { PostgresDriver, Row, SqlExecutor } from '~/executor.ts';

/**
 * The adapter on node-postgres. Pass the client of your transaction as `tx`:
 *
 * ```ts
 * const client = await pool.connect();
 * await client.query('begin');
 * await MemberRoleUpdated.log({ tx: client, ... });
 * await client.query('commit');
 * ```
 */
export function pgAdapter(
  pool: Pool,
  options: PostgresAdapterOptions = {},
): PostgresAdapter<ClientBase> {
  return postgresAdapter(pgDriver(pool), options);
}

/** The driver the adapter and `migrate()` run on. */
export function pgDriver(pool: Pool): PostgresDriver<ClientBase> {
  return {
    pool: executorOf(pool),

    inTransaction(tx) {
      if (typeof (tx as { query?: unknown } | null)?.query !== 'function') {
        throw new AuditAdapterError('tx must be a pg client, from pool.connect()');
      }

      return executorOf(tx);
    },

    async transaction(fn) {
      const client = await pool.connect();
      let broken: Error | undefined;
      // pg reports a lost connection as an `error` event on the client, which crashes the
      // process if nothing listens. The query in progress rejects with it as well.
      function onError(error: Error): void {
        broken = error;
      }

      client.on('error', onError);

      try {
        await client.query('begin');

        const result = await fn(executorOf(client));

        await client.query('commit');

        return result;
      } catch (error) {
        await client.query('rollback').catch((rollbackError: unknown) => {
          // The connection is broken: drop it from the pool instead of reusing it.
          broken =
            rollbackError instanceof Error ? rollbackError : new Error(String(rollbackError));
        });

        throw error;
      } finally {
        client.off('error', onError);
        client.release(broken);
      }
    },
  };
}

function executorOf(client: Pool | ClientBase): SqlExecutor {
  return {
    async query(sql, params) {
      // With no parameters, pg uses the simple protocol, which runs several statements.
      const result =
        params.length === 0 ? await client.query(sql) : await client.query(sql, [...params]);

      return (Array.isArray(result) ? result.at(-1)!.rows : result.rows) as Row[];
    },
  };
}
