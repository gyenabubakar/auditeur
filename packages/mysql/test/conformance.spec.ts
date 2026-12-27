import { describeAdapterConformance } from 'auditeur/adapter-tests';
import { drizzle } from 'drizzle-orm/mysql2';
import { describe } from 'vitest';
import { mysqlAdapter } from '~/adapter/mysql-adapter.ts';
import { drizzleAdapter } from '~/drizzle/drizzle-adapter.ts';
import { DATABASES, scratch } from './support/databases.ts';
import { mysqlTamper } from './support/tamper.ts';

describe.skipIf(DATABASES.length === 0)('MySQL conformance', () => {
  for (const database of DATABASES) {
    describeAdapterConformance(`${database.name}, mysql2`, async () => {
      const db = await scratch(database);

      return {
        adapter: mysqlAdapter(db.driver),
        transaction: (fn) => db.transaction(fn),
        tamper: mysqlTamper(db.pool),
        close: () => db.close(),
      };
    });

    describeAdapterConformance(`${database.name}, drizzle`, async () => {
      const db = await scratch(database);
      const orm = drizzle({ client: db.pool });

      return {
        adapter: drizzleAdapter(orm),
        transaction: (fn) => orm.transaction(fn),
        tamper: mysqlTamper(db.pool),
        close: () => db.close(),
      };
    });
  }
});
