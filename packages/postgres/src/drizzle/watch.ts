import { statementsOf } from '~/watch/statements.ts';
import { copyLog, newLog, stackHere, watchOnce } from '~/watch/watcher.ts';
import type { MutationWatcher, TxLog, Watched } from '~/watch/watcher.ts';

type Query = (sql: string, ...rest: unknown[]) => unknown;
type Body = (connection: Connection) => Promise<unknown>;
type Transaction = (first: unknown, second?: Body) => Promise<unknown>;

/** The parts of Drizzle's Postgres pool, and of a connection in a transaction, used here. */
interface Connection {
  query: Query;
  transaction: Transaction;
  begin?: Transaction;
}

/**
 * Wraps the pool's `query` (statements outside a transaction) and `transaction`: Drizzle runs
 * each statement of a transaction through the connection given to its callback, so the
 * callback gets a copy of it that records them. A commit with no entry throws inside the
 * callback, which makes Drizzle roll back.
 */
export function watchClient(client: Connection, watcher: MutationWatcher): void {
  watchOnce(client, watcher, (watched) => {
    const query = client.query.bind(client);

    client.query = (sql, ...rest) => {
      try {
        for (const statement of statementsOf(sql)) {
          watched.watcher.outsideTransaction(statement, stackHere());
        }
      } catch (error) {
        return Promise.reject(error);
      }

      return query(sql, ...rest);
    };

    const transaction = wrapTransaction(client, watched, null);

    client.transaction = transaction;
    if (client.begin !== undefined) client.begin = transaction;
  });
}

/** `parent` is the log of the transaction a savepoint is opened in, or `null` for a new one. */
function wrapTransaction(target: Connection, watched: Watched, parent: TxLog | null): Transaction {
  const transaction = target.transaction.bind(target);

  return (first, second) => {
    const body = (second ?? first) as Body;
    // The app's frames are lost once a Drizzle query is awaited, so changes are reported
    // with the stack of the code that opened the transaction.
    const stack = stackHere();

    async function run(connection: Connection): Promise<unknown> {
      const log = parent ?? newLog();
      const before = copyLog(log);

      try {
        const result = await body(recording(connection, { watched, log, stack }));

        if (parent === null) watched.watcher.commit(log);

        return result;
      } catch (error) {
        // A rolled-back savepoint takes its changes, and its entries, with it.
        log.changed = before.changed;
        log.audited = before.audited;

        throw error;
      }
    }

    return second === undefined ? transaction(run) : transaction(first, run);
  };
}

interface Recording {
  watched: Watched;
  log: TxLog;
  stack: string;
}

function recording(connection: Connection, into: Recording): Connection {
  return new Proxy(connection, {
    get(target, key) {
      if (key === 'query') {
        return (sql: string, ...rest: unknown[]) => {
          for (const statement of statementsOf(sql)) {
            into.watched.watcher.inTransaction(into.log, statement, into.stack);
          }

          return target.query(sql, ...rest);
        };
      }

      if (key === 'transaction' || key === 'begin') {
        return wrapTransaction(target, into.watched, into.log);
      }

      const value: unknown = Reflect.get(target, key, target);

      return typeof value === 'function' ? (value as Query).bind(target) : value;
    },
  });
}
