import type { MutationWatcher } from '~/watch/watcher.ts';

/** A result row. Auditeur's SQL casts every column it reads to text, so drivers agree. */
export type Row = Record<string, string | null>;

/** Runs one SQL statement with `$1`-style parameters and returns its rows. */
export interface SqlExecutor {
  query(sql: string, params: readonly unknown[]): Promise<Row[]>;
}

/**
 * What a binding gives the adapter: a way to run SQL in the app's transaction, outside any
 * transaction, and in a transaction of the adapter's own.
 */
export interface PostgresDriver<Tx> {
  /** Runs SQL outside any transaction. */
  readonly pool: SqlExecutor;
  /** Runs SQL inside the app's transaction. Throws if `tx` is not one of this driver's. */
  inTransaction(tx: Tx): SqlExecutor;
  /** Runs `fn` in a new transaction: commits when it resolves, rolls back when it throws. */
  transaction<T>(fn: (executor: SqlExecutor) => Promise<T>): Promise<T>;
  /**
   * Dev only: shows the watcher every statement the app runs on this driver's pool, in and out
   * of transactions, Auditeur's own included. A driver that cannot leaves it out.
   */
  watchMutations?(watcher: MutationWatcher): void;
}
