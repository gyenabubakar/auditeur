import type { Pool, PoolClient } from 'pg';
import { statementsOf } from '~/watch/statements.ts';
import { copyLog, newLog, stackHere, watchOnce } from '~/watch/watcher.ts';
import type { MutationWatcher, TxLog, Watched } from '~/watch/watcher.ts';

type Query = (...args: unknown[]) => unknown;

/**
 * Wraps the `query` of each client the pool hands out, `pool.query()` included, and follows
 * `begin`, `commit`, `rollback` and savepoints from the statements, as node-postgres leaves
 * transactions to the app's SQL.
 */
export function watchPool(pool: Pool, watcher: MutationWatcher): void {
  watchOnce(pool, watcher, (watched) => {
    const clients = new WeakSet<PoolClient>();

    pool.on('acquire', (client) => {
      if (clients.has(client)) return;

      clients.add(client);
      watchClient(client, watched);
    });
  });
}

function watchClient(client: PoolClient, watched: Watched): void {
  const query = client.query.bind(client) as Query;
  let log: TxLog | null = null;
  const savepoints = new Map<string, TxLog>();

  (client as unknown as { query: Query }).query = (...args) => {
    const stack = stackHere();
    let ended = false;

    try {
      for (const statement of statementsOf(textOf(args[0]))) {
        switch (statement.control) {
          case 'begin':
            log = newLog();
            savepoints.clear();
            break;

          case 'commit':
            if (log !== null) {
              const committed: TxLog = log;

              log = null;
              ended = true;
              watched.watcher.commit(committed);
            }

            break;

          case 'rollback':
            log = null;
            break;

          case 'savepoint':
            if (log !== null) savepoints.set(statement.savepoint!, copyLog(log));
            break;

          case 'rollback_to': {
            const saved = savepoints.get(statement.savepoint!);

            if (log !== null && saved !== undefined) log = copyLog(saved);
            break;
          }

          default:
            if (log === null) watched.watcher.outsideTransaction(statement, stack);
            else watched.watcher.inTransaction(log, statement, stack);
        }
      }
    } catch (error) {
      // A refused commit rolls back instead, so the transaction ends and nothing commits.
      let done: Promise<unknown> = Promise.resolve();

      if (ended) done = (query('rollback') as Promise<unknown>).catch(() => {});

      const callback = args.at(-1);

      if (typeof callback === 'function') {
        void done.then(() => callback(error));

        return undefined;
      }

      return done.then(() => Promise.reject(error));
    }

    return query(...args);
  };
}

function textOf(arg: unknown): string {
  if (typeof arg === 'string') return arg;

  const text = (arg as { text?: unknown } | null)?.text;

  return typeof text === 'string' ? text : '';
}
