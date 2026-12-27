import { randomUUID } from 'node:crypto';
import { generateDrizzleJson, generateMigration, pushSchema } from 'drizzle-kit/api-postgres';
import { drizzle } from 'drizzle-orm/postgres';
import pg from 'pg';
import { afterEach, describe, expect, it } from 'vitest';
import { postgresAdapter } from '~/adapter/postgres-adapter.ts';
import * as defaultSchema from '~/drizzle/schema.ts';
import { auditeurTables } from '~/drizzle/schema.ts';
import { namesFor } from '~/sql/names.ts';
import { MIGRATIONS } from '~/sql/schema.ts';
import { DATABASES, scratch } from './support/databases.ts';
import type { Scratch } from './support/databases.ts';

const open: Scratch[] = [];

afterEach(async () => {
  await Promise.all(open.splice(0).map((db) => db.close()));
});

/** What drizzle-kit would write for the tables, as a migration from nothing. */
async function drizzleKitSql(tables: Record<string, unknown>): Promise<string[]> {
  return generateMigration(await generateDrizzleJson({}), await generateDrizzleJson(tables));
}

describe.skipIf(DATABASES.length === 0)('the Drizzle tables', () => {
  describe.each(DATABASES)('$name', (database) => {
    it('make, through drizzle-kit and the extras, tables the adapter accepts', async () => {
      const db = await scratch(database, {
        binding: 'drizzle',
        placement: 'search_path',
        migrate: false,
      });

      open.push(db);

      for (const statement of await drizzleKitSql({ ...defaultSchema })) {
        await db.admin.query(statement);
      }

      for (const migration of MIGRATIONS) {
        await db.admin.query(migration.extras(namesFor(db.schema), {}));
      }

      const adapter = postgresAdapter(db.driver, {});

      expect((await adapter.health()).problems).toEqual([]);
    });

    it('match the SQL migration exactly, so drizzle-kit wants to change nothing', async () => {
      // drizzle-kit reads the whole database, and fails when another test drops its schema
      // meanwhile, so this test has a database of its own.
      const admin = new pg.Pool({ connectionString: database.url, max: 1 });
      const name = `t_${randomUUID().replaceAll('-', '')}`;
      const url = new URL(database.url);

      url.pathname = `/${name}`;
      await admin.query(`create database ${name}`);

      const client = drizzle({ connection: { url: url.href, max: 2 } });

      try {
        const db = await scratch(
          { ...database, url: url.href },
          { binding: 'drizzle', placement: 'schema' },
        );

        open.push(db);

        const result = await pushSchema(
          auditeurTables({ schema: db.schema }),
          client as never,
          {
            schemas: [db.schema],
          } as never,
        );

        expect(result.sqlStatements).toEqual([]);
      } finally {
        await client.$client.end();
        await Promise.all(open.splice(0).map((db) => db.close()));
        // Not `with (force)`: a pool ends before its connections have closed. Postgres waits for them,
        // and force kills them, which is an error no test catches.
        await admin.query(`drop database ${name}`);
        await admin.end();
      }
    });
  });
});
