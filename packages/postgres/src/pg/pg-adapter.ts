import { AuditAdapterError } from 'auditeur';
import type { Row, SqlExecutor } from 'auditeur/sql';
import type { ClientBase, Pool } from 'pg';
import { postgresAdapter } from '~/adapter/postgres-adapter.ts';
import type { PostgresAdapter, PostgresAdapterOptions } from '~/adapter/postgres-adapter.ts';
import type { PostgresDriver } from '~/executor.ts';
import { watchPool } from './watch.ts';

export interface PgAdapterOptions extends PostgresAdapterOptions {
  /**
   * Run Auditeur's queries as named prepared statements, so Postgres plans each one once per
   * connection. Defaults to `true`. Set `false` behind a pooler in transaction mode that does
   * not support prepared statements (PgBouncer before 1.21, or without
   * `max_prepared_statements`).
   */
  prepare?: boolean;
}

export interface PgDriverOptions {
  prepare?: boolean;
}

/**
 * Statement names, one per query text, for the whole process: drivers on the same pool share
 * connections, and a connection must never see one name for two texts.
 */
const STATEMENTS = new Map<string, string>();

/**
 * The adapter on node-postgres. Pass the client of your transaction as `tx`:
 *
 * ```ts
 * const client = await pool.connect();
 * await client.query('begin');
 * await audit.log.MemberRoleUpdated({ tx: client, ... });
 * await client.query('commit');
 * ```
 */
export function pgAdapter(pool: Pool, options: PgAdapterOptions = {}): PostgresAdapter<ClientBase> {
  const { prepare, ...adapterOptions } = options;

  return postgresAdapter(pgDriver(pool, prepare === undefined ? {} : { prepare }), adapterOptions);
}

/** The driver the adapter and `migrate()` run on. */
export function pgDriver(pool: Pool, options: PgDriverOptions = {}): PostgresDriver<ClientBase> {
  const statements = options.prepare === false ? null : STATEMENTS;

  function executorOf(client: Pool | ClientBase): SqlExecutor {
    return {
      async query(sql, params) {
        const result = await client.query(queryOf(sql, params));

        return (Array.isArray(result) ? result.at(-1)!.rows : result.rows) as Row[];
      },
    };
  }

  function queryOf(sql: string, params: readonly unknown[]) {
    // With no parameters, pg uses the simple protocol, which runs several statements.
    if (params.length === 0) return { text: sql };

    if (statements === null) return { text: sql, values: [...params] };

    let name = statements.get(sql);

    if (name === undefined) {
      name = `auditeur_${statements.size + 1}`;
      statements.set(sql, name);
    }

    return { name, text: sql, values: [...params] };
  }

  return {
    pool: executorOf(pool),

    watchMutations: (watcher) => watchPool(pool, watcher),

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
