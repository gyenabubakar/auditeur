import { describeAdapterConformance } from 'auditeur/adapter-tests';
import { drizzle } from 'drizzle-orm/libsql';
import { sqliteAdapter } from '~/adapter/sqlite-adapter.ts';
import { drizzleAdapter } from '~/drizzle/drizzle-adapter.ts';
import { waitingClient } from '~/libsql/waiting-client.ts';
import { scratch } from './support/databases.ts';
import { sqliteTamper } from './support/tamper.ts';

describeAdapterConformance('SQLite, libsql', async () => {
  const db = await scratch();

  return {
    adapter: sqliteAdapter(db.driver),
    transaction: (fn) => db.transaction(fn),
    tamper: sqliteTamper(db.client),
    close: () => db.close(),
  };
});

describeAdapterConformance('SQLite, drizzle', async () => {
  const db = await scratch();
  const orm = drizzle({ client: waitingClient(db.client) });

  return {
    adapter: drizzleAdapter(orm),
    transaction: (fn) => orm.transaction(fn),
    tamper: sqliteTamper(db.client),
    close: () => db.close(),
  };
});
