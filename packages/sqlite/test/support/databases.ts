import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createClient } from '@libsql/client';
import type { Client, Transaction } from '@libsql/client';
import type { SchemaOptions, SqlDriver } from 'auditeur/sql';
import { libsqlDriver } from '~/libsql/libsql-adapter.ts';
import { waitingClient } from '~/libsql/waiting-client.ts';
import { migrate } from '~/migrate.ts';

export interface Scratch {
  url: string;
  client: Client;
  driver: SqlDriver<Transaction>;
  transaction<T>(fn: (tx: Transaction) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

export interface ScratchOptions extends SchemaOptions {
  /** Apply Auditeur's migrations. Defaults to `true`. */
  migrate?: boolean;
}

/** A fresh SQLite file with Auditeur's tables. Deleted by `close()`. */
export async function scratch(options: ScratchOptions = {}): Promise<Scratch> {
  const folder = await mkdtemp(join(tmpdir(), 'auditeur-sqlite-'));
  const url = `file:${join(folder, 'test.db')}`;
  const client = createClient({ url });
  const driver = libsqlDriver(client);

  if (options.migrate !== false) {
    await migrate(driver as SqlDriver<unknown>, { storage: options.storage ?? null });
  }

  return {
    url,
    client,
    driver,
    async transaction(fn) {
      const tx = await waitingClient(client).transaction('write');

      try {
        const result = await fn(tx);

        await tx.commit();

        return result;
      } finally {
        tx.close();
      }
    },
    async close() {
      client.close();
      await rm(folder, { recursive: true });
    },
  };
}
