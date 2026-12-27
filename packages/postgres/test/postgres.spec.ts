import {
  AuditConfigError,
  auditeur,
  generateKek,
  generateSigningKey,
  importKek,
  sealHash,
  verifyChain,
} from 'auditeur';
import { TABLES } from 'auditeur/sql';
import { afterEach, describe, expect, it } from 'vitest';
import { postgresAdapter } from '~/adapter/postgres-adapter.ts';
import { migrate } from '~/migrate.ts';
import { pgDriver } from '~/pg/pg-adapter.ts';
import { namesFor } from '~/sql/names.ts';
import { rolesSql, SCHEMA_VERSION } from '~/sql/schema.ts';
import type { PostgresDriver } from '~/executor.ts';
import { DATABASES, scratch } from './support/databases.ts';
import { CONTEXT, EVENTS, roleChange } from './support/events.ts';
import type { Database, Scratch, ScratchOptions } from './support/databases.ts';

const open: Scratch[] = [];
// One KEK for every instance in a test, as one app has.
const KEK = generateKek();

afterEach(async () => {
  await Promise.all(open.splice(0).map((db) => db.close()));
});

async function fresh(database: Database, options: Partial<ScratchOptions> = {}): Promise<Scratch> {
  const db = await scratch(database, { binding: 'pg', placement: 'schema', ...options });

  open.push(db);

  return db;
}

function instance(db: Scratch, sealing: 'deferred' | 'inline' = 'deferred') {
  const database = postgresAdapter(db.driver, db.options);

  return {
    database,
    audit: auditeur({ database, events: EVENTS, keys: { kek: KEK }, sealing }),
  };
}

async function writeRoleChanges(db: Scratch, count: number, sealing?: 'inline'): Promise<void> {
  const { audit } = instance(db, sealing);

  await audit.context.run(CONTEXT, async () => {
    for (let i = 0; i < count; i++) {
      await db.transaction((tx) => audit.log.RoleChanged(roleChange(tx, `role_${i}`)));
    }
  });
}

async function expectValidChain(db: Scratch, tenantId: string): Promise<number> {
  const entries = await postgresAdapter(db.driver, db.options).scan(tenantId, { limit: 10_000 });
  let prevHash: string | null = null;

  for (const [index, entry] of [...entries]
    .sort((a, b) => a.seal!.sequence - b.seal!.sequence)
    .entries()) {
    const hash = await sealHash({
      tenantId,
      sequence: index + 1,
      eventId: entry.id,
      recordedAt: entry.recordedAt,
      bodyHash: entry.bodyHash,
      prevHash,
    });

    expect(entry.seal).toMatchObject({ sequence: index + 1, prevHash, hash });
    prevHash = hash;
  }

  return entries.length;
}

describe.skipIf(DATABASES.length === 0)('Postgres', () => {
  describe.each(DATABASES)('$name', (database) => {
    it('writes an entry through auditeur, with keys, subject refs, the directory and the queue', async () => {
      const db = await fresh(database);

      await writeRoleChanges(db, 1);

      const n = namesFor(db.schema);
      const [entry] = (
        await db.admin.query(`select convert_from(body, 'UTF8') as body from ${n.events}`)
      ).rows;
      const refs = (
        await db.admin.query(
          `select subject_id, role from ${n.subjectRefs} order by role, subject_id`,
        )
      ).rows;
      const directory = (
        await db.admin.query(`select subject_id from ${n.subjects} order by subject_id`)
      ).rows;
      const keys = (
        await db.admin.query(
          `select scope, count(*)::int as count from ${n.keys} group by scope order by scope`,
        )
      ).rows;

      expect(entry.body).not.toContain('example.com');
      expect(entry.body).not.toContain('203.0.113.7');
      expect(refs).toEqual([
        { subject_id: 'usr_zoe', role: 'actor' },
        { subject_id: 'usr_ada', role: 'affected_user' },
        { subject_id: 'usr_ada', role: 'pii:/metadata/contact' },
        { subject_id: 'usr_ada', role: 'target' },
      ]);
      expect(directory).toEqual([{ subject_id: 'usr_ada' }, { subject_id: 'usr_zoe' }]);
      expect(keys).toEqual([
        { scope: 'index', count: 1 },
        { scope: 'subject', count: 2 },
      ]);

      expect(
        (await db.admin.query(`select count(*)::int as count from ${n.pending}`)).rows[0].count,
      ).toBe(1);
    });

    it('refuses UPDATE, DELETE and TRUNCATE on entries and seals', async () => {
      const db = await fresh(database);
      const { audit } = instance(db);

      await writeRoleChanges(db, 1);
      await audit.seal();

      const n = namesFor(db.schema);

      for (const table of [n.events, n.seals]) {
        await expect(db.admin.query(`update ${table} set tenant_id = 'x'`)).rejects.toThrow(
          /insert-only/,
        );
        await expect(db.admin.query(`delete from ${table}`)).rejects.toThrow(/insert-only/);
        await expect(db.admin.query(`truncate ${table} cascade`)).rejects.toThrow(/insert-only/);
      }
    });

    it('leaves no partial seal when the sealer is killed mid-batch, and the next run finishes', async () => {
      const db = await fresh(database);
      const n = namesFor(db.schema);
      const adapter = postgresAdapter(db.driver, db.options);

      await writeRoleChanges(db, 30);

      // Hold the seals table, so the sealer stops at its insert with its batch half done.
      const blocker = await db.admin.connect();

      await blocker.query(`begin; lock table ${n.seals} in exclusive mode`);

      // The failure is expected before anything awaits it, so catch it from the start.
      const run = expect(adapter.seal(CONTEXT.tenantId, { limit: 100 })).rejects.toThrow();
      let pid: number | undefined;

      while (pid === undefined) {
        const waiting = await db.admin.query(
          `select pid from pg_stat_activity where wait_event_type = 'Lock' and query like '%insert into ${n.seals}%'`,
        );

        pid = waiting.rows[0]?.pid;
      }

      await db.admin.query('select pg_terminate_backend($1)', [pid]);
      await run;
      await blocker.query('rollback');
      blocker.release();

      expect(
        (await db.admin.query(`select count(*)::int as count from ${n.seals}`)).rows[0].count,
      ).toBe(0);
      expect((await adapter.health()).pending).toBe(30);
      expect(await adapter.seal(CONTEXT.tenantId, { limit: 100 })).toEqual({
        sealed: 30,
        lastSequence: 30,
      });
      expect(await expectValidChain(db, CONTEXT.tenantId)).toBe(30);
    });

    it('seals inline, with no entry ever in the queue', async () => {
      const db = await fresh(database);
      const n = namesFor(db.schema);

      await writeRoleChanges(db, 3, 'inline');

      expect(
        (await db.admin.query(`select count(*)::int as count from ${n.pending}`)).rows[0].count,
      ).toBe(0);
      expect(await expectValidChain(db, CONTEXT.tenantId)).toBe(3);
    });

    it('reports what is wrong with the tables, and refuses to write until it is fixed', async () => {
      const db = await fresh(database);
      const n = namesFor(db.schema);
      const { database: adapter, audit } = instance(db);

      expect((await adapter.health()).problems).toEqual([]);

      await db.admin.query(
        `alter trigger auditeur_release_only on ${n.holds} rename to another_trigger`,
      );
      expect((await adapter.health()).problems).toEqual([
        "auditeur_holds has no auditeur_release_only trigger: apply Auditeur's triggers (auditeur generate)",
      ]);
      await db.admin.query(
        `alter trigger another_trigger on ${n.holds} rename to auditeur_release_only`,
      );

      await db.admin.query(`drop trigger auditeur_insert_only on ${n.events}`);

      expect((await adapter.health()).problems).toEqual([
        "auditeur_events has no auditeur_insert_only trigger: apply Auditeur's triggers (auditeur generate)",
      ]);
      expect((await audit.health()).problems).toEqual([
        "auditeur_events has no auditeur_insert_only trigger: apply Auditeur's triggers (auditeur generate)",
      ]);
      await expect(
        audit.context.run(CONTEXT, () => audit.deny.ExportDenied({ reason: 'no' })),
      ).rejects.toThrow(AuditConfigError);

      await db.admin.query(
        `create trigger auditeur_insert_only before update or delete on ${n.events}
         for each row execute function ${n.refuseChange}()`,
      );
      await db.admin.query(`alter table ${n.events} add column note text not null`);

      expect((await adapter.health()).problems).toEqual([
        "auditeur_events.note is not Auditeur's: it is NOT NULL with no default, so every insert fails",
      ]);

      await db.admin.query(`alter table ${n.events} drop column note`);
      await db.admin.query(`alter table ${n.events} add column note text not null default ''`);
      await audit.context.run(CONTEXT, () => audit.deny.ExportDenied({ reason: 'no' }));

      await db.admin.query(
        `update ${n.meta} set value = '${SCHEMA_VERSION + 1}' where key = 'schema_version'`,
      );

      expect((await adapter.health()).problems).toEqual([
        `The tables are at schema version ${SCHEMA_VERSION + 1}, newer than this package knows (${SCHEMA_VERSION}): upgrade @auditeur/postgres`,
      ]);
    });

    it('reports missing tables', async () => {
      const db = await fresh(database, { migrate: false });
      const adapter = postgresAdapter(db.driver, db.options);
      const problems = (await adapter.health()).problems;

      expect(problems).toContain("auditeur_events is missing: apply Auditeur's migrations");
      expect(problems).toHaveLength(Object.keys(TABLES).length);
      expect((await instance(db).audit.health()).problems).toEqual(problems);
      await expect(adapter.pendingTenants({ limit: 10 })).rejects.toThrow(AuditConfigError);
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
      const appTables = namesFor(app.schema);
      const logTables = namesFor(log.schema);
      const audit = auditeur({
        database: postgresAdapter(app.driver, app.options),
        events: EVENTS,
        keys: { kek: KEK },
        storage: { log: postgresAdapter(log.driver, log.options) },
      });

      // Each database has only its own tables: the log database has no keys.
      const placed = await Promise.all([
        app.admin.query(
          `select to_regclass('${appTables.events}')::text as events, to_regclass('${appTables.keys}')::text as keys`,
        ),
        log.admin.query(
          `select to_regclass('${logTables.events}')::text as events, to_regclass('${logTables.keys}')::text as keys, to_regclass('${logTables.intake}')::text as intake`,
        ),
      ]);

      expect(placed[0].rows[0]).toEqual({ events: null, keys: expect.any(String) });
      expect(placed[1].rows[0]).toEqual({ events: expect.any(String), keys: null, intake: null });

      await audit.context.run(CONTEXT, async () => {
        await app.transaction((tx) => audit.log.RoleChanged(roleChange(tx, 'kept')));
        await expect(
          app.transaction(async (tx) => {
            await audit.log.RoleChanged(roleChange(tx, 'rolled_back'));
            throw new Error('roll back');
          }),
        ).rejects.toThrow('roll back');
      });

      const [queued] = (await app.admin.query(`select id, recorded_at from ${appTables.intake}`))
        .rows;

      expect(await audit.health()).toMatchObject({
        problems: [],
        outbox: { pending: 1, oldestPendingMs: expect.any(Number) },
      });

      // Forwarders running at once: none fails, and each entry is copied once.
      const runs = await Promise.all([audit.forward(), audit.forward(), audit.forward()]);

      expect(runs.reduce((sum, run) => sum + run.forwarded, 0)).toBe(1);
      expect(await audit.forward()).toEqual({ forwarded: 0, more: false });
      expect((await app.admin.query(`select 1 from ${appTables.intake}`)).rowCount).toBe(0);
      expect((await audit.health()).outbox).toEqual({ pending: 0, oldestPendingMs: null });

      const { rows } = await log.admin.query(
        `select id, recorded_at from ${namesFor(log.schema).events}`,
      );

      expect(rows).toEqual([queued]);

      await audit.seal();
      expect(await audit.verify({ tenantId: CONTEXT.tenantId })).toMatchObject({ ok: true });
    });

    it('commits app writes while the log database is down, and forwards them once it is back', async () => {
      const app = await fresh(database, { storage: 'app' });
      const log = await fresh(database, { storage: 'log' });
      const down = { now: true };

      function unreachable(): void {
        if (down.now) throw new Error('connect ECONNREFUSED 10.0.0.9:5432');
      }

      const logDriver: PostgresDriver<unknown> = {
        pool: {
          query: async (sql, params) => (unreachable(), log.driver.pool.query(sql, params)),
        },
        inTransaction: (tx) => log.driver.inTransaction(tx),
        transaction: async (fn) => (unreachable(), log.driver.transaction(fn)),
      };

      const audit = auditeur({
        database: postgresAdapter(app.driver, app.options),
        events: EVENTS,
        keys: { kek: KEK },
        storage: { log: postgresAdapter(logDriver, log.options) },
      });

      await audit.context.run(CONTEXT, () =>
        app.transaction((tx) => audit.log.RoleChanged(roleChange(tx, 'while_down'))),
      );
      await expect(audit.forward()).rejects.toThrow(/ECONNREFUSED/);

      const appTables = namesFor(app.schema);
      const waiting = await app.admin.query(
        `select (select count(*) from ${appTables.intake})::int as outbox,
           (select count(*) from ${appTables.keys} where scope = 'subject')::int as keys`,
      );

      expect(waiting.rows[0]).toEqual({ outbox: 1, keys: 2 });

      down.now = false;

      expect(await audit.forward()).toEqual({ forwarded: 1, more: false });
      await audit.seal();

      const [entry] = (await audit.context.run(CONTEXT, () => audit.query())).entries;

      expect(entry?.changes?.after).toEqual({ role: 'while_down' });
      expect(entry?.affectedUser).toMatchObject({ email: 'ada@example.com' });
    });

    it('creates no key for a write that rolls back, with split storage', async () => {
      const app = await fresh(database, { storage: 'app' });
      const log = await fresh(database, { storage: 'log' });
      const audit = auditeur({
        database: postgresAdapter(app.driver, app.options),
        events: EVENTS,
        keys: { kek: KEK },
        storage: { log: postgresAdapter(log.driver, log.options) },
      });

      await expect(
        audit.context.run(CONTEXT, () =>
          app.transaction(async (tx) => {
            await audit.log.RoleChanged(roleChange(tx));
            throw new Error('roll back');
          }),
        ),
      ).rejects.toThrow('roll back');

      const { rows } = await app.admin.query(
        `select count(*)::int as count from ${namesFor(app.schema).keys}`,
      );

      expect(rows[0].count).toBe(0);
    });

    it('says which database is which when a process is given only one of a split pair', async () => {
      const app = await fresh(database, { storage: 'app' });
      const log = await fresh(database, { storage: 'log' });

      function only(db: Scratch) {
        return auditeur({
          database: postgresAdapter(db.driver, db.options),
          events: EVENTS,
          keys: { kek: KEK },
        });
      }

      function write(audit: ReturnType<typeof only>, db: Scratch) {
        return audit.context.run(CONTEXT, () =>
          db.transaction((tx) => audit.log.RoleChanged(roleChange(tx))),
        );
      }

      await expect(write(only(log), log)).rejects.toThrow(
        /log database of split storage: it has no keys.*storage\.log/,
      );
      await expect(write(only(app), app)).rejects.toThrow(
        /app database of split storage.*storage\.log/,
      );
      // Each database alone is healthy: only its own tables are checked.
      expect((await postgresAdapter(app.driver, app.options).health()).problems).toEqual([]);
      expect((await postgresAdapter(log.driver, log.options).health()).problems).toEqual([]);
    });

    it('erases and purges with split storage, as the eraser and the purger of each database', async () => {
      const app = await fresh(database, { storage: 'app' });
      const log = await fresh(database, { storage: 'log' });

      await app.admin.query(rolesSql(namesFor(app.schema), { storage: 'app' }));
      await log.admin.query(rolesSql(namesFor(log.schema), { storage: 'log' }));

      const signing = { current: { keyId: 'sig_1', privateKey: await generateSigningKey() } };
      const retention = { tiers: { standard: '30d' }, default: 'standard' };
      const operator = {
        tenantId: CONTEXT.tenantId,
        actor: { type: 'system' as const, name: 'ops' },
      };

      async function as(role: string) {
        const [appLogin, logLogin] = await Promise.all([
          fresh(database, { role, migrate: false }),
          fresh(database, { role, migrate: false }),
        ]);

        return auditeur({
          database: postgresAdapter(appLogin.driver, app.options),
          storage: { log: postgresAdapter(logLogin.driver, log.options) },
          events: EVENTS,
          keys: { kek: KEK },
          signing,
          retention,
        });
      }

      const writer = await as('auditeur_writer');

      await writer.context.run(CONTEXT, async () => {
        await app.transaction((tx) => writer.log.RoleChanged(roleChange(tx, 'one')));
        await app.transaction((tx) => writer.log.RoleChanged(roleChange(tx, 'two')));
      });
      await writer.forward();
      await postgresAdapter(log.driver, log.options).seal(CONTEXT.tenantId, { limit: 10 });
      await moveToJanuary2025(log);

      const eraser = await as('auditeur_eraser');
      const receipt = await eraser.context.run(operator, () =>
        eraser.erase({ subjectId: 'usr_ada' }),
      );

      expect(receipt.kidsDestroyed).toHaveLength(1);
      await expect(
        writer.context.run(operator, () => writer.erase({ subjectId: 'usr_zoe' })),
      ).rejects.toThrow(/permission denied/);

      const purger = await as('auditeur_purger');
      const report = await purger.purge({ tenantId: CONTEXT.tenantId });

      expect(report.tiers).toEqual([expect.objectContaining({ count: 2, deleted: 2 })]);
      expect(report.cleanedUp).toBe(1);

      // Zoë was only in the purged entries: her key is gone from the app database. Ada is in
      // the erasure's entry, which stays: her key stays too, destroyed.
      const { rows } = await app.admin.query(
        `select subject_id, wrapped is null as destroyed from ${namesFor(app.schema).keys}
         where scope = 'subject' order by subject_id`,
      );

      expect(rows).toEqual([{ subject_id: 'usr_ada', destroyed: true }]);
    });

    it('migrates once, and does nothing the second time', async () => {
      const db = await fresh(database, { migrate: false });
      const driver = pgDriver(db.admin);

      expect(await migrate(driver, { schema: db.schema })).toEqual({ from: 0, to: SCHEMA_VERSION });
      expect(await migrate(driver, { schema: db.schema })).toEqual({
        from: SCHEMA_VERSION,
        to: SCHEMA_VERSION,
      });

      const [started] = (
        await db.admin.query(
          `select value from ${namesFor(db.schema).meta} where key = 'logging_started_at'`,
        )
      ).rows;

      expect(started.value).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    });

    it.each([null, 'monthly'] as const)(
      'migrates through the Drizzle driver too (partition: %s)',
      async (partition) => {
        const db = await fresh(database, { binding: 'drizzle', migrate: false });

        expect(await migrate(db.driver, { schema: db.schema, partition })).toEqual({
          from: 0,
          to: SCHEMA_VERSION,
        });
        expect((await postgresAdapter(db.driver, db.options).health()).problems).toEqual([]);
      },
    );

    it('never deadlocks when two transactions create the same new keys in opposite orders', async () => {
      const db = await fresh(database);
      const keys = postgresAdapter(db.driver, db.options).keyStore(await importKek(KEK));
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

    it('puts entries in the month partition, not the default one, when partitioned', async () => {
      const db = await fresh(database, { partition: 'monthly' });
      const n = namesFor(db.schema);

      await writeRoleChanges(db, 2);

      const rows = (
        await db.admin.query(`select tableoid::regclass::text as partition from ${n.events}`)
      ).rows;

      expect(rows).toHaveLength(2);
      expect(rows[0].partition).toMatch(/auditeur_events_\d{4}_\d{2}$/);
      await expect(db.admin.query(`truncate ${rows[0].partition}`)).rejects.toThrow(/insert-only/);
    });

    it('refuses a second row for one entry when partitioned, and verify() catches one added anyway', async () => {
      const db = await fresh(database, { partition: 'monthly' });
      const n = namesFor(db.schema);
      const adapter = postgresAdapter(db.driver, db.options);

      await writeRoleChanges(db, 1);
      await adapter.seal(CONTEXT.tenantId, { limit: 10 });

      const copy = `insert into ${n.events} (tenant_id, recorded_at, id, format, body, body_hash,
          action, actor_type, outcome, changed_fields)
        select tenant_id, recorded_at + interval '1 day', id, format, 'x', body_hash,
          action, actor_type, outcome, changed_fields
        from ${n.events}`;

      await expect(db.admin.query(copy)).rejects.toThrow(/already exists/);
      await db.admin.query(`set session_replication_role = replica; ${copy}`);

      const report = await verifyChain(adapter, { tenantId: CONTEXT.tenantId });

      expect(report.problems.map((problem) => problem.kind)).toContain('duplicate_entry');
    });

    it('works with the least-rights roles: the writer cannot change entries, the sealer can seal', async () => {
      const db = await fresh(database);
      const n = namesFor(db.schema);

      await db.admin.query(rolesSql(n, { inline: true }));

      const writer = await fresh(database, { role: 'auditeur_writer', migrate: false });
      const sealer = await fresh(database, { role: 'auditeur_sealer', migrate: false });
      const asWriter = { ...writer, schema: db.schema, options: db.options };
      const asSealer = { ...sealer, schema: db.schema, options: db.options };

      await writeRoleChanges(asWriter, 2);
      await writeRoleChanges(asWriter, 1, 'inline');
      await expect(
        writer.driver.pool.query(`update ${n.events} set action = 'x'`, []),
      ).rejects.toThrow(/permission denied/);
      await expect(writer.driver.pool.query(`delete from ${n.pending}`, [])).rejects.toThrow(
        /permission denied/,
      );

      expect(
        await postgresAdapter(asSealer.driver, db.options).seal(CONTEXT.tenantId, { limit: 10 }),
      ).toEqual({
        sealed: 2,
        lastSequence: 3,
      });
      await expect(
        sealer.driver.pool.query(
          `insert into ${n.keys} (tenant_id, kid, scope, kek_id) values ('t', 'k', 'entry', 'x')`,
          [],
        ),
      ).rejects.toThrow(/permission denied/);
      expect(await expectValidChain(asSealer, CONTEXT.tenantId)).toBe(3);

      // The sealer signs checkpoints; the writer can read and verify them, but not forge one.
      const signing = { current: { keyId: 'sig_1', privateKey: await generateSigningKey() } };
      const sealerAudit = auditeur({
        database: postgresAdapter(asSealer.driver, db.options),
        events: {},
        keys: { kek: KEK },
        signing,
        checkpoints: { every: 1 },
      });

      expect((await sealerAudit.seal()).checkpoints).toBe(1);

      const writerAudit = auditeur({
        database: postgresAdapter(asWriter.driver, db.options),
        events: {},
        keys: { kek: KEK },
        signing: { publicKeys: { sig_1: (await sealerAudit.publicKeys()).keys[0]!.x } },
      });

      expect(await writerAudit.verify({ tenantId: CONTEXT.tenantId })).toMatchObject({
        ok: true,
        checked: 3,
        checkpoints: 1,
      });
      await expect(writer.driver.pool.query(`delete from ${n.checkpoints}`, [])).rejects.toThrow(
        /permission denied/,
      );
    });

    it('purges as the purger, dropping a month partition whole, and only the purger can', async () => {
      const db = await fresh(database, { partition: 'monthly' });
      const n = namesFor(db.schema);
      const old = `${db.schema}.auditeur_events_2025_01`;

      await db.admin.query(rolesSql(n));
      await db.admin.query(
        `create table ${old} partition of ${n.events} for values from ('2025-01-01 00:00:00+00') to ('2025-02-01 00:00:00+00')`,
      );
      await writeRoleChanges(db, 3);
      await postgresAdapter(db.driver, db.options).seal(CONTEXT.tenantId, { limit: 10 });
      await moveToJanuary2025(db);

      const signing = { current: { keyId: 'sig_1', privateKey: await generateSigningKey() } };
      const retention = { tiers: { standard: '30d' }, default: 'standard' };
      async function as(role: string) {
        const login = await fresh(database, { role, migrate: false });

        return auditeur({
          database: postgresAdapter(login.driver, db.options),
          events: EVENTS,
          keys: { kek: KEK },
          signing,
          retention,
        });
      }

      const writer = await as('auditeur_writer');

      await expect(writer.purge({ tenantId: CONTEXT.tenantId })).rejects.toThrow(
        /permission denied/,
      );

      const report = await (await as('auditeur_purger')).purge({ tenantId: CONTEXT.tenantId });

      expect(report.tiers).toEqual([expect.objectContaining({ count: 3, deleted: 3 })]);
      expect(report.cleanedUp).toBe(1);
      expect((await db.admin.query(`select to_regclass('${old}') as gone`)).rows[0].gone).toBe(
        null,
      );

      // The people only those entries mentioned: their references, keys and emails are gone.
      const left = await db.admin.query(
        `select (select count(*) from ${n.subjectRefs})::int as refs,
           (select count(*) from ${n.keys} where scope = 'subject')::int as keys,
           (select count(*) from ${n.subjects})::int as emails`,
      );

      expect(left.rows[0]).toEqual({ refs: 0, keys: 0, emails: 0 });
      expect(await writer.verify({ tenantId: CONTEXT.tenantId })).toMatchObject({
        ok: true,
        purged: 3,
      });
    });

    it('purges with unqualified table names, found through the search_path', async () => {
      const db = await fresh(database, { placement: 'search_path' });

      await writeRoleChanges(db, 2);
      await postgresAdapter(db.driver, db.options).seal(CONTEXT.tenantId, { limit: 10 });
      await moveToJanuary2025(db);

      const audit = auditeur({
        database: postgresAdapter(db.driver, db.options),
        events: EVENTS,
        keys: { kek: KEK },
        signing: { current: { keyId: 'sig_1', privateKey: await generateSigningKey() } },
        retention: { tiers: { standard: '30d' }, default: 'standard' },
      });

      expect((await audit.purge({ tenantId: CONTEXT.tenantId })).tiers[0]).toMatchObject({
        deleted: 2,
      });
    });

    it('cleans up after a purge only once its delete step is done', async () => {
      const db = await fresh(database);
      const n = namesFor(db.schema);
      const adapter = postgresAdapter(db.driver, db.options);

      await writeRoleChanges(db, 1);
      await adapter.seal(CONTEXT.tenantId, { limit: 10 });
      // A record whose delete has not finished: its entries are still there, as between the
      // two steps of a purge that drops months.
      await db.admin.query(
        `insert into ${n.purges} (tenant_id, purge_id, tier, before, ranges, count, created_at, key_id, signature)
         values ($1, 'p_open', 'standard', now(), '[[1, 1]]', 1, now(), 'k', '\\x00')`,
        [CONTEXT.tenantId],
      );

      expect(await adapter.cleanUpPurges({ tenantId: CONTEXT.tenantId, batch: 10 })).toBe(0);
      await expect(
        db.admin.query(`select ${n.purgeCleanup}($1, 'p_open', 0, 10)`, [CONTEXT.tenantId]),
      ).rejects.toThrow(/not done deleting/);
      expect(
        (await db.admin.query(`select count(*)::int as refs from ${n.subjectRefs}`)).rows[0].refs,
      ).toBeGreaterThan(0);
    });

    it('erases as the eraser; the writer cannot destroy keys', async () => {
      const db = await fresh(database);
      const n = namesFor(db.schema);

      await db.admin.query(rolesSql(n));
      await writeRoleChanges(db, 1);

      async function as(role: string) {
        const login = await fresh(database, { role, migrate: false });

        return auditeur({
          database: postgresAdapter(login.driver, db.options),
          events: EVENTS,
          keys: { kek: KEK },
        });
      }

      function erase(audit: Awaited<ReturnType<typeof as>>) {
        return audit.context.run(CONTEXT, () => audit.erase({ subjectId: 'usr_ada' }));
      }

      await expect(erase(await as('auditeur_writer'))).rejects.toThrow(/permission denied/);
      expect((await erase(await as('auditeur_eraser'))).kidsDestroyed).toHaveLength(1);
    });

    it('rewraps keys as the eraser; the writer cannot', async () => {
      const db = await fresh(database);
      const n = namesFor(db.schema);
      const next = generateKek();

      await db.admin.query(rolesSql(n));
      await writeRoleChanges(db, 1);

      async function as(role: string) {
        const login = await fresh(database, { role, migrate: false });

        return auditeur({
          database: postgresAdapter(login.driver, db.options),
          events: EVENTS,
          keys: { kek: next, kekId: 'kek_2', readWith: [{ kek: KEK, kekId: 'kek_1' }] },
        });
      }

      function rewrap(audit: Awaited<ReturnType<typeof as>>) {
        return audit.context.run(CONTEXT, () => audit.rewrapKeys());
      }

      await expect(rewrap(await as('auditeur_writer'))).rejects.toThrow(/permission denied/);
      expect((await rewrap(await as('auditeur_eraser'))).tenants[0]!.count).toBeGreaterThan(0);
    });
  });
});

/**
 * Moves the tenant's sealed entries to January 2025, as if they were written then: their
 * `recorded_at` changes, so their seals are recomputed, and the chain stays valid.
 */
async function moveToJanuary2025(db: Scratch): Promise<void> {
  const n = namesFor(db.schema);
  const client = await db.admin.connect();

  try {
    await client.query('begin');
    await client.query('set local session_replication_role = replica');

    const { rows } = await client.query(
      `select s.sequence::int as sequence, e.id, encode(e.body_hash, 'hex') as body_hash
       from ${n.seals} s join ${n.events} e on e.tenant_id = s.tenant_id and e.id = s.event_id
       where s.tenant_id = $1 order by s.sequence`,
      [CONTEXT.tenantId],
    );
    let prevHash: string | null = null;

    for (const row of rows) {
      const recordedAt = `2025-01-15T00:00:00.00${row.sequence}Z`;
      const hash = await sealHash({
        tenantId: CONTEXT.tenantId,
        sequence: row.sequence,
        eventId: row.id,
        recordedAt,
        bodyHash: row.body_hash,
        prevHash,
      });

      await client.query(`update ${n.events} set recorded_at = $2 where id = $1`, [
        row.id,
        recordedAt,
      ]);
      await client.query(
        `update ${n.seals} set prev_hash = decode($3, 'hex'), hash = decode($4, 'hex')
         where tenant_id = $1 and sequence = $2`,
        [CONTEXT.tenantId, row.sequence, prevHash, hash],
      );
      prevHash = hash;
    }

    await client.query(`update ${n.heads} set hash = decode($2, 'hex') where tenant_id = $1`, [
      CONTEXT.tenantId,
      prevHash,
    ]);
    await client.query('commit');
  } finally {
    client.release();
  }
}
