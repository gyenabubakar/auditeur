import { AuditAdapterError } from 'auditeur';
import { toBase64 } from 'auditeur/sql';
import type { Client, InStatement, ResultSet, Transaction } from '@libsql/client';
import type { Row, SqlDriver, SqlExecutor } from 'auditeur/sql';
import { sqliteAdapter } from '~/adapter/sqlite-adapter.ts';
import type { SqliteAdapter, SqliteAdapterOptions } from '~/adapter/sqlite-adapter.ts';
import { beginWrite, whenFree } from './begin-write.ts';

/**
 * The adapter on `@libsql/client`, for a SQLite file or a libSQL server such as Turso. Pass the
 * transaction as `tx`:
 *
 * ```ts
 * const tx = await client.transaction('write');
 * await audit.log.MemberRoleUpdated({ tx, ... });
 * await tx.commit();
 * ```
 */
export function libsqlAdapter(
  client: Client,
  options: SqliteAdapterOptions = {},
): SqliteAdapter<Transaction> {
  return sqliteAdapter(libsqlDriver(client), options);
}

/** The driver the adapter and `migrate()` run on. */
export function libsqlDriver(client: Client): SqlDriver<Transaction> {
  async function transaction<T>(fn: (executor: SqlExecutor) => Promise<T>): Promise<T> {
    const tx = await beginWrite(client);

    try {
      const result = await fn(executorOf((statement) => tx.execute(statement)));

      await tx.commit();

      return result;
    } finally {
      // Rolls back what was not committed.
      tx.close();
    }
  }

  const direct = executorOf((statement) => whenFree(() => client.execute(statement)));

  return {
    pool: {
      query(sql, params) {
        const reads = /^(select|with|pragma)\b/i.test(sql);

        if (reads || client.protocol !== 'file') return direct.query(sql, params);

        // On a file, a write that finds it busy spoils its connection: see `beginWrite`.
        return transaction((exec) => exec.query(sql, params));
      },
    },

    inTransaction(tx) {
      const given = tx as { execute?: unknown; commit?: unknown } | null;

      // Only a transaction has `commit`: a client would run each statement on its own.
      if (typeof given?.execute !== 'function' || typeof given.commit !== 'function') {
        throw new AuditAdapterError("tx must be a transaction of client.transaction('write')");
      }

      return executorOf((statement) => tx.execute(statement));
    },

    transaction,
  };
}

export function executorOf(run: (statement: InStatement) => PromiseLike<ResultSet>): SqlExecutor {
  return {
    async query(sql, params) {
      const { columns, rows, rowsAffected } = await run({
        sql,
        args: params as (string | ArrayBuffer | null)[],
      });

      if (columns.length === 0) {
        return rowsAffected > 0 ? [{ affected: String(rowsAffected) }] : [];
      }

      return rows.map((row): Row =>
        Object.fromEntries(columns.map((column) => [column, textOf(row[column])])),
      );
    },
  };
}

function textOf(value: unknown): string | null {
  if (value === null || value === undefined) return null;

  return value instanceof ArrayBuffer ? toBase64(new Uint8Array(value)) : String(value);
}
