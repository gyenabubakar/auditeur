import {
  AuditConfigError,
  auditeur,
  defineEvent,
  generateKek,
  generateSigningKey,
  importKek,
} from 'auditeur';
import { TABLES } from 'auditeur/sql';
import { drizzle } from 'drizzle-orm/mysql2';
import { createPool } from 'mysql2/promise';
import { afterEach, describe, expect, it } from 'vitest';
import type { SqlDriver } from 'auditeur/sql';
import type { Pool, RowDataPacket } from 'mysql2/promise';
import { mysqlAdapter } from '~/adapter/mysql-adapter.ts';
import { drizzleAdapter, drizzleDriver } from '~/drizzle/drizzle-adapter.ts';
import { migrate } from '~/migrate.ts';
import { mysql2Adapter, mysql2Driver } from '~/mysql2/mysql2-adapter.ts';
import { SCHEMA_VERSION } from '~/sql/schema.ts';
import { DATABASES, scratch } from './support/databases.ts';
import { CONTEXT, EVENTS, roleChange } from './support/events.ts';
import type { Database, Scratch, ScratchOptions } from './support/databases.ts';

const open: Scratch[] = [];
const KEK = generateKek();

afterEach(async () => {
  await Promise.all(open.splice(0).map((db) => db.close()));
});

async function fresh(database: Database, options: ScratchOptions = {}): Promise<Scratch> {
  const db = await scratch(database, options);

  open.push(db);

  return db;
}

function instance(db: Scratch, sealing: 'deferred' | 'inline' = 'deferred') {
  const database = mysqlAdapter(db.driver);

  return {
    database,
    audit: auditeur({ database, events: EVENTS, keys: { kek: KEK }, sealing }),
  };
}

async function writeRoleChanges(db: Scratch, times: number): Promise<void> {
  const { audit } = instance(db);

  await audit.context.run(CONTEXT, async () => {
    for (let i = 0; i < times; i++) {
      await db.transaction((tx) => audit.log.RoleChanged(roleChange(tx, `role_${i}`)));
    }
  });
}

async function select(pool: Pool, sql: string): Promise<RowDataPacket[]> {
  const [rows] = await pool.query<RowDataPacket[]>(sql);

  return rows;
}

async function count(pool: Pool, table: string): Promise<number> {
  const [row] = await select(pool, `select count(*) as n from ${table}`);

  return Number(row!.n);
}

describe.skipIf(DATABASES.length === 0)('MySQL', () => {
  describe.each(DATABASES)('$name', (database) => {
    it('writes an entry through auditeur, with keys, subject refs, the directory and the queue', async () => {
      const db = await fresh(database);

      await writeRoleChanges(db, 1);

      const [entry] = await select(
        db.pool,
        'select convert(body using utf8mb4) as body from auditeur_events',
      );

      expect(entry!.body).not.toContain('example.com');
      expect(entry!.body).not.toContain('203.0.113.7');
      expect(
        await select(db.pool, 'select subject_id, role from auditeur_subject_refs order by role'),
      ).toEqual([
        { subject_id: 'usr_zoe', role: 'actor' },
        { subject_id: 'usr_ada', role: 'affected_user' },
        { subject_id: 'usr_ada', role: 'pii:/metadata/contact' },
        { subject_id: 'usr_ada', role: 'target' },
      ]);
      expect(await count(db.pool, 'auditeur_subjects')).toBe(2);
      expect(await count(db.pool, 'auditeur_keys')).toBe(3);

      expect(await count(db.pool, 'auditeur_pending')).toBe(1);
    });

    it('refuses UPDATE and DELETE on entries and seals', async () => {
      const db = await fresh(database);

      await writeRoleChanges(db, 1);
      await instance(db).audit.seal();

      for (const table of ['auditeur_events', 'auditeur_seals']) {
        await expect(db.pool.query(`update ${table} set tenant_id = 'x'`)).rejects.toThrow(
          /insert-only/,
        );
        await expect(db.pool.query(`delete from ${table}`)).rejects.toThrow(/insert-only/);
      }

      // A purge record opens only the entries it lists.
      await db.pool.query(
        "insert into auditeur_purges (tenant_id, purge_id, tier, `before`, ranges, count, created_at, key_id, signature) values (?, 'p_other', 'standard', now(3), '[[2, 9]]', 8, now(3), 'k', '')",
        [CONTEXT.tenantId],
      );
      await expect(db.pool.query('delete from auditeur_events')).rejects.toThrow(/insert-only/);
    });

    it('leaves no partial seal when the sealer is killed mid-batch, and the next run finishes', async () => {
      const db = await fresh(database);
      const adapter = mysqlAdapter(db.driver);

      await writeRoleChanges(db, 30);

      // Another connection holds the seal the batch must insert, so the sealer waits half done.
      const blocker = await db.pool.getConnection();

      await blocker.beginTransaction();
      await blocker.query(
        "insert into auditeur_seals (tenant_id, sequence, event_id, prev_hash, hash) values (?, 15, 'blocker', '', '')",
        [CONTEXT.tenantId],
      );

      // The sealer gets a connection of its own, so the test knows which one to kill.
      const sealerPool = createPool({ uri: db.url, connectionLimit: 1 });
      const [sealer] = await select(sealerPool, 'select connection_id() as id');
      let settled = false;
      const run = mysql2Adapter(sealerPool)
        .seal(CONTEXT.tenantId, { limit: 100 })
        .then(
          () => null,
          (error: unknown) => error,
        )
        .finally(() => {
          settled = true;
        });

      await expect
        .poll(() => count(db.pool, 'performance_schema.data_lock_waits'), { timeout: 10_000 })
        .toBeGreaterThan(0);
      expect(settled).toBe(false);

      await db.pool.query(`kill ${sealer!.id}`);
      expect(await run).toBeInstanceOf(Error);
      await sealerPool.end();
      await blocker.rollback();
      blocker.release();

      expect(await count(db.pool, 'auditeur_seals')).toBe(0);
      expect((await adapter.health()).pending).toBe(30);
      expect(await adapter.seal(CONTEXT.tenantId, { limit: 100 })).toEqual({
        sealed: 30,
        lastSequence: 30,
      });
      expect(await instance(db).audit.verify({ tenantId: CONTEXT.tenantId })).toMatchObject({
        ok: true,
      });
    });

    it('undoes a failed write, so the app can catch the error and commit', async () => {
      const db = await fresh(database);
      const { audit } = instance(db);

      await audit.health();
      await db.pool.query('create table app_rows (id int primary key)');
      // Fails after the entry itself is in.
      await db.pool.query(
        "create trigger refuse before insert on auditeur_subject_refs for each row signal sqlstate '45000' set message_text = 'refused'",
      );

      await db.transaction(async (tx) => {
        await tx.query('insert into app_rows values (1)');
        await expect(
          audit.context.run(CONTEXT, () => audit.log.RoleChanged(roleChange(tx))),
        ).rejects.toThrow();
      });

      expect(await count(db.pool, 'app_rows')).toBe(1);
      expect(await count(db.pool, 'auditeur_events')).toBe(0);
      expect(await count(db.pool, 'auditeur_pending')).toBe(0);
    });

    it('refuses a tenant ID that is too long, instead of cutting it short', async () => {
      const db = await fresh(database);
      const { audit } = instance(db);

      await expect(
        audit.context.run({ ...CONTEXT, tenantId: 't'.repeat(192) }, () =>
          audit.deny.ExportDenied({ reason: 'no' }),
        ),
      ).rejects.toThrow();
      expect(await count(db.pool, 'auditeur_events')).toBe(0);
    });

    it('keeps tenants apart whose IDs differ only by case, accent or a trailing space', async () => {
      const db = await fresh(database);
      const { audit } = instance(db);
      const tenants = ['acme', 'Acme', 'acmé', 'acme '];

      for (const tenantId of tenants) {
        await audit.context.run({ ...CONTEXT, tenantId }, () =>
          audit.deny.ExportDenied({ reason: 'no' }),
        );
      }

      for (const tenantId of tenants) {
        const { entries } = await audit.context.run({ ...CONTEXT, tenantId }, () => audit.query());

        expect(entries).toHaveLength(1);
      }
    });

    it('reports what is wrong with the tables, and refuses to write until it is fixed', async () => {
      const db = await fresh(database);
      const { database: adapter, audit } = instance(db);

      expect((await adapter.health()).problems).toEqual([]);

      await db.pool.query('drop trigger auditeur_events_no_update');

      expect((await adapter.health()).problems).toEqual([
        "auditeur_events has no auditeur_events_no_update trigger: apply Auditeur's triggers (auditeur generate)",
      ]);
      await expect(
        audit.context.run(CONTEXT, () => audit.deny.ExportDenied({ reason: 'no' })),
      ).rejects.toThrow(AuditConfigError);

      await db.pool.query(
        "create trigger auditeur_events_no_update before update on auditeur_events for each row signal sqlstate '45000'",
      );
      await db.pool.query('alter table auditeur_events add column note varchar(10) not null');

      expect((await adapter.health()).problems).toEqual([
        "auditeur_events.note is not Auditeur's: it is NOT NULL with no default, so every insert fails",
      ]);

      await db.pool.query("alter table auditeur_events alter column note set default ''");
      await audit.context.run(CONTEXT, () => audit.deny.ExportDenied({ reason: 'no' }));

      await db.pool.query(
        `update auditeur_meta set value = '${SCHEMA_VERSION + 1}' where \`key\` = 'schema_version'`,
      );

      expect((await adapter.health()).problems).toEqual([
        `The tables are at schema version ${SCHEMA_VERSION + 1}, newer than this package knows (${SCHEMA_VERSION}): upgrade @auditeur/mysql`,
      ]);
    });

    it('reports missing tables', async () => {
      const db = await fresh(database, { migrate: false });
      const problems = (await mysqlAdapter(db.driver).health()).problems;

      expect(problems).toContain("auditeur_events is missing: apply Auditeur's migrations");
      expect(problems).toHaveLength(Object.keys(TABLES).length);
    });

    it('reports a session that is not strict', async () => {
      const db = await fresh(database);
      const pool = createPool({ uri: db.url, connectionLimit: 1 });

      try {
        await pool.query("set session sql_mode = 'NO_BACKSLASH_ESCAPES'");

        expect((await mysql2Adapter(pool).health()).problems).toEqual([
          expect.stringContaining('sql_mode is not strict'),
          expect.stringContaining('NO_BACKSLASH_ESCAPES'),
        ]);
      } finally {
        await pool.end();
      }
    });

    it('works for a user who can only read and write rows', async () => {
      const db = await fresh(database);
      const url = new URL(db.url);
      const name = url.pathname.slice(1);

      await db.pool.query(`create user ${name} identified by 'pw'`);
      await db.pool.query(`grant select, insert, update, delete on ${name}.* to ${name}`);

      url.username = name;
      url.password = 'pw';

      const pool = createPool({ uri: url.href, connectionLimit: 2 });

      try {
        const audit = auditeur({
          database: mysql2Adapter(pool),
          events: EVENTS,
          keys: { kek: KEK },
        });

        await audit.context.run(CONTEXT, () => audit.deny.ExportDenied({ reason: 'no' }));
        await audit.seal();

        expect((await audit.health()).problems).toEqual([]);
        expect(await audit.verify({ tenantId: CONTEXT.tenantId })).toMatchObject({ ok: true });
      } finally {
        await pool.end();
        await db.pool.query(`drop user ${name}`);
      }
    });

    it('refuses what is not a promise pool or its connection', async () => {
      const db = await fresh(database);
      const { audit } = instance(db);

      expect(() => mysql2Driver({ promise: () => undefined } as never)).toThrow(/mysql2\/promise/);

      for (const tx of [db.pool, {}, null]) {
        await expect(
          audit.context.run(CONTEXT, () => audit.log.RoleChanged(roleChange(tx))),
        ).rejects.toThrow();
      }

      expect(await count(db.pool, 'auditeur_events')).toBe(0);
    });

    it('returns the personal data of a replayed entry in the transaction that wrote it', async () => {
      const db = await fresh(database);
      const { audit } = instance(db);

      function event(tx: unknown) {
        return { ...roleChange(tx), idempotencyKey: 'once' };
      }

      const [first, replay] = await audit.context.run(CONTEXT, () =>
        db.transaction(async (tx) => [
          await audit.log.RoleChanged(event(tx)),
          await audit.log.RoleChanged(event(tx)),
        ]),
      );

      expect(replay!.id).toBe(first!.id);
      expect(replay!.metadata).toEqual({ contact: 'ada@example.com' });
    });

    it('writes to the outbox in the app transaction, and forward() copies to the log database', async () => {
      const app = await fresh(database, { storage: 'app' });
      const log = await fresh(database, { storage: 'log' });
      const audit = auditeur({
        database: mysqlAdapter(app.driver),
        events: EVENTS,
        keys: { kek: KEK },
        storage: { log: mysqlAdapter(log.driver) },
      });

      await audit.context.run(CONTEXT, async () => {
        await app.transaction((tx) => audit.log.RoleChanged(roleChange(tx, 'kept')));
        await expect(
          app.transaction(async (tx) => {
            await audit.log.RoleChanged(roleChange(tx, 'rolled_back'));
            throw new Error('roll back');
          }),
        ).rejects.toThrow('roll back');
      });

      const queued = await select(app.pool, 'select id, recorded_at from auditeur_intake');

      expect(await audit.health()).toMatchObject({ problems: [], outbox: { pending: 1 } });

      // Forwarders running at once: none fails, and each entry is copied once.
      const runs = await Promise.all([audit.forward(), audit.forward(), audit.forward()]);

      expect(runs.reduce((sum, run) => sum + run.forwarded, 0)).toBe(1);
      expect(await count(app.pool, 'auditeur_intake')).toBe(0);
      expect(await select(log.pool, 'select id, recorded_at from auditeur_events')).toEqual(queued);

      await audit.seal();
      expect(await audit.verify({ tenantId: CONTEXT.tenantId })).toMatchObject({ ok: true });
    });

    it('says which database is which when a process is given only one of a split pair', async () => {
      const app = await fresh(database, { storage: 'app' });
      const log = await fresh(database, { storage: 'log' });

      function write(db: Scratch) {
        const { audit } = instance(db);

        return audit.context.run(CONTEXT, () =>
          db.transaction((tx) => audit.log.RoleChanged(roleChange(tx))),
        );
      }

      await expect(write(log)).rejects.toThrow(/log database of split storage/);
      await expect(write(app)).rejects.toThrow(/app database of split storage/);
      expect((await mysqlAdapter(app.driver).health()).problems).toEqual([]);
      expect((await mysqlAdapter(log.driver).health()).problems).toEqual([]);
    });

    it('migrates once, also when several deploys start at once', async () => {
      const db = await fresh(database, { migrate: false });
      const driver = db.driver as SqlDriver<unknown>;
      const runs = await Promise.all([migrate(driver), migrate(driver), migrate(driver)]);

      expect(runs.map((run) => run.from).sort()).toEqual([0, SCHEMA_VERSION, SCHEMA_VERSION]);
      expect((await mysqlAdapter(db.driver).health()).problems).toEqual([]);

      const [started] = await select(
        db.pool,
        "select value from auditeur_meta where `key` = 'logging_started_at'",
      );

      expect(started!.value).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    });

    it('migrates and writes through Drizzle, and refuses its db as tx', async () => {
      const db = await fresh(database, { migrate: false });
      const orm = drizzle({ client: db.pool });

      expect(await migrate(drizzleDriver(orm) as SqlDriver<unknown>)).toEqual({
        from: 0,
        to: SCHEMA_VERSION,
      });

      const audit = auditeur({
        database: drizzleAdapter(orm),
        events: EVENTS,
        keys: { kek: KEK },
      });

      await audit.context.run(CONTEXT, async () => {
        await orm.transaction((tx) => audit.log.RoleChanged(roleChange(tx)));
        await expect(audit.log.RoleChanged(roleChange(orm))).rejects.toThrow(/db\.transaction/);

        // Drizzle puts values into the SQL text: quotes, backslashes and question marks must survive.
        const reason = 'it\'s "50%" \\ $1 ? \n 日本 🎉';

        await audit.deny.ExportDenied({ reason });

        const { entries } = await audit.query({ filter: 'outcome:denied' });

        expect(entries.map((entry) => entry.denialReason)).toEqual([reason]);
      });
    });

    it('reports a missing trigger only when its user may see the triggers of that table', async () => {
      const db = await fresh(database);
      const url = new URL(db.url);
      const name = url.pathname.slice(1);

      url.username = `u_${name}`;
      url.password = 'secret';
      await db.pool.query(`create user '${url.username}' identified by '${url.password}'`);

      const pool = createPool({ uri: url.href, connectionLimit: 1 });

      try {
        await db.pool.query(
          `grant select, insert, update, delete on ${name}.* to '${url.username}'`,
        );
        expect((await mysql2Adapter(pool).health()).problems).toEqual([]);

        await db.pool.query(`grant trigger on ${name}.auditeur_holds to '${url.username}'`);
        expect((await mysql2Adapter(pool).health()).problems).toEqual([]);

        await db.pool.query('drop trigger auditeur_holds_release_only');
        await db.pool.query('drop trigger auditeur_seals_no_update');
        expect((await mysql2Adapter(pool).health()).problems).toEqual([
          "auditeur_holds has no auditeur_holds_release_only trigger: apply Auditeur's triggers (auditeur generate)",
        ]);

        // A right that comes from a role, which MySQL does not list.
        await db.pool.query(`revoke trigger on ${name}.auditeur_holds from '${url.username}'`);
        await db.pool.query(`create role 'r_${name}'`);
        await db.pool.query(`grant trigger on ${name}.* to 'r_${name}'`);
        await db.pool.query(`grant 'r_${name}' to '${url.username}'`);
        await pool.query(`set role 'r_${name}'`);

        expect((await mysql2Adapter(pool).health()).problems).toEqual([
          "auditeur_seals has no auditeur_seals_no_update trigger: apply Auditeur's triggers (auditeur generate)",
          "auditeur_holds has no auditeur_holds_release_only trigger: apply Auditeur's triggers (auditeur generate)",
        ]);
      } finally {
        await pool.end();
        await db.pool.query(`drop role if exists 'r_${name}'`);
        await db.pool.query(`drop user '${url.username}'`);
      }
    });

    it('goes on with a migration that stopped halfway', async () => {
      const db = await fresh(database);

      await db.pool.query("delete from auditeur_meta where `key` = 'schema_version'");
      await db.pool.query('drop trigger auditeur_seals_no_update');
      await db.pool.query('drop table auditeur_intake');

      expect(await migrate(db.driver as SqlDriver<unknown>)).toEqual({
        from: 0,
        to: SCHEMA_VERSION,
      });
      expect((await mysqlAdapter(db.driver).health()).problems).toEqual([]);
      expect(await count(db.pool, 'auditeur_locks')).toBe(1536);
    });

    it('says so when the connection has no database', async () => {
      const db = await fresh(database, { migrate: false });
      const url = new URL(db.url);

      url.pathname = '/';

      const pool = createPool({ uri: url.href, connectionLimit: 1 });

      try {
        await expect(migrate(mysql2Driver(pool) as SqlDriver<unknown>)).rejects.toThrow(
          /no database/,
        );
      } finally {
        await pool.end();
      }
    });

    it('never deadlocks when two transactions create the same new keys in opposite orders', async () => {
      const db = await fresh(database);
      const keys = mysqlAdapter(db.driver).keyStore(await importKek(KEK));
      const failures: unknown[] = [];

      for (let round = 0; round < 40; round++) {
        const a = `usr_${round}_a`;
        const b = `usr_${round}_b`;

        await Promise.all(
          [
            [a, b],
            [b, a],
          ].map((subjects) =>
            db
              .transaction((tx) =>
                keys.keysFor(tx, 't', { subjects, tenant: ['index'], entry: false }),
              )
              .catch((error: unknown) => failures.push(error)),
          ),
        );
      }

      expect(failures).toEqual([]);
    });

    it('cleans up after a purge only once its delete step is done', async () => {
      const db = await fresh(database);
      const adapter = mysqlAdapter(db.driver);

      await writeRoleChanges(db, 1);
      await adapter.seal(CONTEXT.tenantId, { limit: 10 });
      await db.pool.query(
        "insert into auditeur_purges (tenant_id, purge_id, tier, `before`, ranges, count, created_at, key_id, signature) values (?, 'p_open', 'standard', now(3), '[[1, 1]]', 1, now(3), 'k', '')",
        [CONTEXT.tenantId],
      );

      const refs = await count(db.pool, 'auditeur_subject_refs');

      expect(await adapter.cleanUpPurges({ tenantId: CONTEXT.tenantId, batch: 10 })).toBe(0);
      expect(await count(db.pool, 'auditeur_subject_refs')).toBe(refs);
    });

    it('purges, and leaves the connection unable to delete entries', async () => {
      const db = await fresh(database, { poolSize: 1 });
      const Imported = defineEvent('billing.imported', { source: 'external', standalone: true });
      const audit = auditeur({
        database: mysqlAdapter(db.driver),
        events: { Imported },
        keys: { kek: KEK },
        signing: { current: { keyId: 'sig_1', privateKey: await generateSigningKey() } },
        retention: { tiers: { short: '30d' }, default: 'short' },
      });

      await audit.context.run({ ...CONTEXT, actor: { type: 'system', name: 'job' } }, async () => {
        for (const days of [90, 80, 0]) {
          await audit.log.Imported({
            occurredAt: new Date(Date.now() - days * 86_400_000).toISOString(),
          });
        }

        await audit.seal();
        expect((await audit.purge()).tiers[0]!.deleted).toBe(2);
        await audit.seal();
      });

      await expect(db.pool.query('delete from auditeur_events')).rejects.toThrow(/insert-only/);
      expect(await audit.verify({ tenantId: CONTEXT.tenantId })).toMatchObject({ ok: true });
    });
  });
});
