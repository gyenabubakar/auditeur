import { AuditError, auditeur, generateKek } from 'auditeur';
import { sql } from 'drizzle-orm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Auditeur } from 'auditeur';
import type pg from 'pg';
import { postgresAdapter } from '~/adapter/postgres-adapter.ts';
import type { PostgresAdapter } from '~/adapter/postgres-adapter.ts';
import { DATABASES, scratch } from './support/databases.ts';
import { CONTEXT, EVENTS, roleChange } from './support/events.ts';
import type { Binding, Database, Scratch } from './support/databases.ts';

const open: Scratch[] = [];
const KEK = generateKek();

afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(open.splice(0).map((db) => db.close()));
});

interface Setup {
  db: Scratch;
  database: PostgresAdapter<unknown>;
  audit: Auditeur<unknown, typeof EVENTS>;
  /** Runs SQL in the app's transaction. */
  run(tx: unknown, text: string): Promise<unknown>;
  /** Runs `fn` in a savepoint of the app's transaction. */
  savepoint(tx: unknown, fn: () => Promise<void>): Promise<void>;
  count(table: string): Promise<number>;
}

async function setup(
  database: Database,
  binding: Binding,
  onMissing: 'warn' | 'throw',
): Promise<Setup> {
  const db = await scratch(database, { binding, placement: 'search_path' });

  open.push(db);
  await db.admin.query(
    'create table members (id text primary key, role text); create table "ApiKeys" (id text primary key); create table notes (id text)',
  );
  await db.admin.query(`insert into members values ('usr_ada', 'viewer')`);

  const adapter = postgresAdapter(db.driver, db.options);
  const audit = auditeur({
    database: adapter,
    events: EVENTS,
    keys: { kek: KEK },
    dev: { auditedTables: ['members', 'ApiKeys'], onMissing },
  });

  return {
    db,
    database: adapter,
    audit,
    run(tx, text) {
      if (binding === 'pg') return (tx as pg.ClientBase).query(text);

      return (tx as { execute(query: unknown): Promise<unknown> }).execute(sql.raw(text));
    },
    async savepoint(tx, fn) {
      if (binding === 'drizzle') {
        await (tx as { transaction(body: () => Promise<void>): Promise<void> }).transaction(fn);

        return;
      }

      const client = tx as pg.ClientBase;

      await client.query('savepoint inner_work');

      try {
        await fn();
      } catch (error) {
        await client.query('rollback to savepoint inner_work');

        throw error;
      }
    },
    async count(table) {
      const result = await db.admin.query<{ count: string }>(
        `select count(*)::text as count from ${db.schema}.${table}`,
      );

      return Number(result.rows[0]!.count);
    },
  };
}

describe.skipIf(DATABASES.length === 0)('unaudited changes', () => {
  describe.each(DATABASES)('$name', (database) => {
    describe.each(['pg', 'drizzle'] as const)('%s', (binding) => {
      it('passes a change logged in its transaction', async () => {
        const { db, database: adapter, audit, run } = await setup(database, binding, 'throw');

        await audit.context.run(CONTEXT, () =>
          db.transaction(async (tx) => {
            await run(tx, `update members set role = 'admin' where id = 'usr_ada'`);
            await audit.log.RoleChanged(roleChange(tx));
          }),
        );

        expect(() => adapter.expectEveryMutationAudited()).not.toThrow();
      });

      it('warns once, with the table and the stack, when a change commits with no entry', async () => {
        const { db, database: adapter, run, count } = await setup(database, binding, 'warn');
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

        async function cronJob(): Promise<void> {
          await db.transaction((tx) =>
            run(tx, `insert into members values ('usr_${crypto.randomUUID()}', 'viewer')`),
          );
        }

        for (let night = 0; night < 2; night++) await cronJob();

        expect(await count('members')).toBe(3);
        expect(warn).toHaveBeenCalledOnce();
        expect(warn.mock.calls[0]![0]).toMatch(
          /changed members and reached its commit with no audit entry/,
        );
        expect(warn.mock.calls[0]![0]).toMatch(/cronJob/);
        expect(() => adapter.expectEveryMutationAudited()).toThrow(/members/);

        expect(() => adapter.expectEveryMutationAudited()).not.toThrow();
      });

      it('throws on commit in throw mode, and nothing commits', async () => {
        const { db, run, count } = await setup(database, binding, 'throw');

        await expect(
          db.transaction(async (tx) => {
            await run(tx, `insert into members values ('usr_grace', 'viewer')`);
            await run(tx, 'insert into notes values (1)');
          }),
        ).rejects.toThrow(AuditError);

        expect(await count('members')).toBe(1);
        expect(await count('notes')).toBe(0);
      });

      it('does not report a rolled-back transaction or savepoint', async () => {
        const {
          db,
          database: adapter,
          audit,
          run,
          savepoint,
        } = await setup(database, binding, 'throw');

        await expect(
          db.transaction(async (tx) => {
            await run(tx, `delete from members`);
            throw new Error('changed my mind');
          }),
        ).rejects.toThrow('changed my mind');

        await audit.context.run(CONTEXT, () =>
          db.transaction(async (tx) => {
            await savepoint(tx, async () => {
              await run(tx, `update members set role = 'admin'`);
              throw new Error('inner');
            }).catch(() => {});
            await run(tx, 'insert into notes values (1)');
          }),
        );

        // An entry written in a savepoint that rolls back does not count.
        await expect(
          audit.context.run(CONTEXT, () =>
            db.transaction(async (tx) => {
              await run(tx, `update members set role = 'admin'`);
              await savepoint(tx, async () => {
                await audit.log.RoleChanged(roleChange(tx));
                throw new Error('inner');
              }).catch(() => {});
            }),
          ),
        ).rejects.toThrow(/changed members/);

        expect(() => adapter.expectEveryMutationAudited()).toThrow(/members/);
      });

      it('ignores tables that are not audited', async () => {
        const { db, database: adapter, run } = await setup(database, binding, 'throw');

        await db.transaction((tx) => run(tx, 'insert into notes values (1)'));
        await db.driver.pool.query('delete from notes', []);

        expect(() => adapter.expectEveryMutationAudited()).not.toThrow();
      });

      it('matches quoted and schema-qualified names', async () => {
        const { db, run, count } = await setup(database, binding, 'throw');

        await expect(
          db.transaction((tx) => run(tx, `insert into "${db.schema}"."ApiKeys" values ('key_1')`)),
        ).rejects.toThrow(/changed ApiKeys/);
        await expect(
          db.transaction((tx) => run(tx, `update ${db.schema}.MEMBERS set role = 'admin'`)),
        ).rejects.toThrow(/changed members/);

        expect(await count('"ApiKeys"')).toBe(0);
      });

      it('refuses a change outside a transaction in throw mode, and warns in warn mode', async () => {
        const thrower = await setup(database, binding, 'throw');

        const refused = await thrower.db.driver.pool
          .query(`update members set role = 'admin'`, [])
          .catch((error: unknown) => error as Error);

        // Drizzle wraps the error of a query in its own, with ours as the cause.
        expect(binding === 'pg' ? refused : (refused as Error).cause).toBeInstanceOf(AuditError);
        expect(String((refused as Error).cause ?? refused)).toMatch(
          /members was changed outside a transaction/,
        );
        expect(await thrower.count(`members where role = 'admin'`)).toBe(0);

        const warner = await setup(database, binding, 'warn');
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

        await warner.db.driver.pool.query(`update members set role = 'admin'`, []);

        expect(warn).toHaveBeenCalledOnce();
        expect(() => warner.database.expectEveryMutationAudited()).toThrow(/outside a transaction/);
      });
    });
  });
});
