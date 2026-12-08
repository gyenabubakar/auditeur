import {
  AuditConfigError,
  auditeur,
  generateKek,
  generateSigningKey,
  importKek,
  sealHash,
  verifyChain,
} from 'auditeur';
import { afterEach, describe, expect, it } from 'vitest';
import { postgresAdapter } from '~/adapter/postgres-adapter.ts';
import { migrate } from '~/migrate.ts';
import { pgDriver } from '~/pg/pg-adapter.ts';
import { namesFor, TABLES } from '~/sql/names.ts';
import { rolesSql, SCHEMA_VERSION } from '~/sql/schema.ts';
import { DATABASES, scratch } from './support/databases.ts';
import { CONTEXT, EVENTS, ExportDenied, roleChange, RoleChanged } from './support/events.ts';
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
      await db.transaction((tx) => audit.log(RoleChanged, roleChange(tx, `role_${i}`)));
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

      await db.admin.query(`drop trigger auditeur_insert_only on ${n.events}`);

      expect((await adapter.health()).problems).toEqual([
        "auditeur_events has no auditeur_insert_only trigger: apply Auditeur's triggers (auditeur generate)",
      ]);
      await expect(
        audit.context.run(CONTEXT, () => audit.deny(ExportDenied, { reason: 'no' })),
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
      await audit.context.run(CONTEXT, () => audit.deny(ExportDenied, { reason: 'no' }));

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
          await audit.log(RoleChanged, event(tx)),
          await audit.log(RoleChanged, event(tx)),
        ]),
      );

      expect(replay!.id).toBe(first!.id);
      expect(replay!.metadata).toEqual({ contact: 'ada@example.com' });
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
        events: [],
        keys: { kek: KEK },
        signing,
        checkpoints: { every: 1 },
      });

      expect((await sealerAudit.seal()).checkpoints).toBe(1);

      const writerAudit = auditeur({
        database: postgresAdapter(asWriter.driver, db.options),
        events: [],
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
  });
});
