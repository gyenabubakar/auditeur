import { AuditAdapterError, AuditConfigError } from 'auditeur';
import { sql } from 'drizzle-orm';
import type { Row, SqlExecutor } from 'auditeur/sql';
import type { AnyRelations, SQL } from 'drizzle-orm';
import type { PostgresDatabase } from 'drizzle-orm/postgres';
import { postgresAdapter } from '~/adapter/postgres-adapter.ts';
import type { PostgresAdapter, PostgresAdapterOptions } from '~/adapter/postgres-adapter.ts';
import type { PostgresDriver } from '~/executor.ts';
import { watchClient } from './watch.ts';

/** The transaction type of a Drizzle database. It carries the app's relations. */
export type DrizzleTx<Db extends PostgresDatabase<AnyRelations>> = Parameters<
  Parameters<Db['transaction']>[0]
>[0];

interface Executes {
  execute(query: SQL, mode: 'objects'): PromiseLike<Row[]>;
}

interface GuardedClient {
  outsideTransaction?<T>(fn: () => T | Promise<T>): Promise<T>;
}

/**
 * The adapter on Drizzle's own Postgres driver (`drizzle-orm/postgres`). Pass the `tx` of
 * `db.transaction()`:
 *
 * ```ts
 * await db.transaction(async (tx) => {
 *   await audit.log.MemberRoleUpdated({ tx, ... });
 * });
 * ```
 */
export function drizzleAdapter<Db extends PostgresDatabase<AnyRelations>>(
  db: Db,
  options: PostgresAdapterOptions = {},
): PostgresAdapter<DrizzleTx<Db>> {
  return postgresAdapter(drizzleDriver(db), options);
}

/** The driver the adapter and `migrate()` run on. */
export function drizzleDriver<Db extends PostgresDatabase<AnyRelations>>(
  db: Db,
): PostgresDriver<DrizzleTx<Db>> {
  const client = (db as { $client?: GuardedClient }).$client;

  // Drizzle's pool refuses to be used inside one of its own transactions, to catch queries
  // that meant to use `tx`. Auditeur means it: a denial must commit even if the app's
  // transaction rolls back, so its own work runs on a separate connection.
  function outside<T>(fn: () => Promise<T>): Promise<T> {
    return client?.outsideTransaction === undefined ? fn() : client.outsideTransaction(fn);
  }

  const pool = executorOf(db as unknown as Executes);

  return {
    pool: { query: (text, params) => outside(() => pool.query(text, params)) },

    inTransaction(tx) {
      if (typeof (tx as { execute?: unknown } | null)?.execute !== 'function') {
        throw new AuditAdapterError('tx must be the transaction of db.transaction()');
      }

      return executorOf(tx as unknown as Executes);
    },

    transaction: (fn) =>
      outside(() => db.transaction((tx) => fn(executorOf(tx as unknown as Executes)))),

    watchMutations(watcher) {
      if (client === undefined) {
        throw new AuditConfigError('dev.auditedTables needs a Drizzle database with a $client');
      }

      watchClient(client as unknown as Parameters<typeof watchClient>[0], watcher);
    },
  };
}

function executorOf(target: Executes): SqlExecutor {
  return {
    async query(text, params) {
      return [...(await target.execute(toSql(text, params), 'objects'))];
    },
  };
}

/** Turns `$1`-style SQL into Drizzle's `sql`, each parameter sent as a parameter. */
function toSql(text: string, params: readonly unknown[]): SQL {
  if (params.length === 0) return sql.raw(text);

  const chunks: SQL[] = [];
  let last = 0;

  for (const match of text.matchAll(/\$(\d+)/g)) {
    chunks.push(sql.raw(text.slice(last, match.index)), sql`${params[Number(match[1]) - 1]}`);
    last = match.index + match[0].length;
  }

  chunks.push(sql.raw(text.slice(last)));

  return sql.join(chunks);
}
