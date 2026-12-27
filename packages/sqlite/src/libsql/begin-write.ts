import { AuditAdapterError } from 'auditeur';
import type { Client, Transaction } from '@libsql/client';

/** How long a write waits for another transaction to end. */
const WAIT_MS = 5000;

/**
 * Starts a write transaction, once no other transaction is writing.
 *
 * On a file, `client.transaction('write')` that finds the database busy spoils its connection:
 * `@libsql/client` (0.18) leaves the failed `begin` open, and nothing on that connection commits
 * any more. `executeMultiple` closes its statements, so the lock is taken with it. Its `commit`
 * fails at once on a connection that is spoiled already: that one is kept aside, so the client
 * gives another one, until this transaction has started.
 */
export async function beginWrite(client: Client): Promise<Transaction> {
  if (client.protocol !== 'file') return whenFree(() => client.transaction('write'));

  const spoiled: Transaction[] = [];

  function free(): void {
    for (const tx of spoiled.splice(0)) tx.close();
  }

  try {
    return await whenFree(async () => {
      for (;;) {
        const tx = await client.transaction('deferred').catch((error: unknown) => {
          // The client may have no more connections than the ones kept aside.
          free();

          throw error;
        });

        // The client's own `timeout` would wait with the whole process stopped, so a transaction
        // of the same process could never end. Set to 0 here, busy fails at once.
        const restore = await busyTimeout(tx).catch((error: unknown) => {
          tx.close();

          throw error;
        });

        try {
          await tx.executeMultiple('pragma busy_timeout = 0; commit; begin immediate');
          await tx.executeMultiple(restore);

          return tx;
        } catch (error) {
          if ((error as Error).message.includes('statements in progress')) {
            await tx.executeMultiple(restore);
            spoiled.push(tx);
          } else {
            // The client hands out the connection it got back last, so this one.
            tx.close();
            await client.executeMultiple(restore);

            throw error;
          }
        }
      }
    });
  } finally {
    free();
  }
}

/** The statement that sets the connection's timeout back to what it is now. */
async function busyTimeout(tx: Transaction): Promise<string> {
  const { rows } = await tx.execute('pragma busy_timeout');

  return `pragma busy_timeout = ${Number(rows[0]?.timeout ?? 0)}`;
}

/** Runs `work` again while another transaction is writing. */
export async function whenFree<T>(work: () => Promise<T>): Promise<T> {
  const until = Date.now() + WAIT_MS;

  for (;;) {
    try {
      return await work();
    } catch (error) {
      if (!isBusy(error)) throw error;

      if (Date.now() >= until) {
        throw new AuditAdapterError(
          `Another transaction kept SQLite locked for ${WAIT_MS / 1000} seconds. SQLite lets one transaction write at a time: end yours before you call deny(), or anything else that takes no tx.`,
          // An in-memory database gives another code for the same thing.
          {
            cause: Object.assign(new Error('SQLITE_BUSY', { cause: error }), {
              code: 'SQLITE_BUSY',
            }),
          },
        );
      }

      await new Promise((resolve) => setTimeout(resolve, 5 + Math.random() * 20));
    }
  }
}

function isBusy(error: unknown): boolean {
  const { code } = error as { code?: string };

  // The second: an in-memory database has one connection, and an open transaction holds it.
  return code === 'SQLITE_BUSY' || code === 'TRANSACTION_ACTIVE';
}
