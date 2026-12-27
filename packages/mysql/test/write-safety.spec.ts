import { auditeur, defineEvent, generateKek, generateSigningKey, pii } from 'auditeur';
import { KEYS } from 'auditeur/sql';
import { afterEach, describe, expect, it } from 'vitest';
import * as z from 'zod';
import type { Ctx } from 'auditeur/sql';
import type { RowDataPacket } from 'mysql2/promise';
import { mysqlAdapter } from '~/adapter/mysql-adapter.ts';
import { MYSQL } from '~/adapter/mysql-dialect.ts';
import { DATABASES, scratch } from './support/databases.ts';
import { CONTEXT, EVENTS, roleChange, RoleChanged } from './support/events.ts';
import type { Database, Scratch, ScratchOptions } from './support/databases.ts';

const open: Scratch[] = [];
const KEK = generateKek();
const DAY = 86_400_000;
const SYSTEM = { ...CONTEXT, actor: { type: 'system' as const, name: 'job' } };
const SAM = { id: 'usr_sam', email: 'sam@example.com', name: 'Sam' };
const ZOE = { id: 'usr_zoe', email: 'zoe@example.com', name: 'Zoe' };

const Imported = defineEvent('billing.imported', {
  source: 'external',
  affectedUser: 'required',
  standalone: true,
  metadata: z.object({ contact: z.string().optional() }),
  privacy: { 'metadata.contact': pii('affectedUser') },
});

afterEach(async () => {
  await Promise.all(open.splice(0).map((db) => db.close()));
});

async function fresh(database: Database, options: ScratchOptions = {}): Promise<Scratch> {
  const db = await scratch(database, options);

  open.push(db);

  return db;
}

function instance(db: Scratch, sealing: 'deferred' | 'inline' = 'deferred') {
  return auditeur({
    database: mysqlAdapter(db.driver),
    events: { ...EVENTS, Imported },
    keys: { kek: KEK },
    sealing,
  });
}

type Auditor = ReturnType<typeof instance>;

function within<T>(work: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    work,
    new Promise<never>((_, reject) => {
      setTimeout(() => reject(new Error(`still waiting after ${ms} ms`)), ms);
    }),
  ]);
}

function sleep(ms: number): Promise<unknown> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function gate() {
  let release!: () => void;
  const opened = new Promise<void>((resolve) => (release = resolve));

  return { open: release, opened };
}

/** The input of a role change for the person `user`, who has an email, so a key and a directory row. */
function person(user: string, tx: unknown) {
  return {
    tx: tx as never,
    target: { id: user, name: user },
    affectedUser: { id: user, email: `${user}@example.com`, name: user },
    changes: { fields: ['role'], before: { role: 'viewer' }, after: { role: 'admin' } },
    metadata: {},
  };
}

/** An entry for `subject` that happened at `occurredAt`, written in `tx` when there is one. */
function imported(occurredAt: Date, tx?: unknown, subject = SAM) {
  return {
    ...(tx === undefined ? {} : { tx: tx as never }),
    occurredAt: occurredAt.toISOString(),
    affectedUser: subject,
    metadata: { contact: subject.email },
  };
}

/** Writes for one person, waits, then for another, in one transaction. */
function writeTwo(db: Scratch, audit: Auditor, people: [string, string]): Promise<void> {
  const [first, second] = people;

  return db.transaction(async (tx) => {
    await audit.log.RoleChanged(person(first, tx));
    await sleep(500);
    await audit.log.RoleChanged(person(second, tx));
  });
}

async function purging(db: Scratch) {
  return auditeur({
    database: mysqlAdapter(db.driver),
    events: { Imported },
    keys: { kek: KEK },
    signing: { current: { keyId: 'sig_1', privateKey: await generateSigningKey() } },
    retention: { tiers: { short: '30d' }, default: 'short' },
  });
}

describe.skipIf(DATABASES.length === 0)('MySQL write safety', () => {
  describe.each(DATABASES)('$name', (database) => {
    it.each(['deferred', 'inline'] as const)(
      'makes the first write on a pool of one connection, sealing %s',
      async (sealing) => {
        const db = await fresh(database, { poolSize: 1 });
        const audit = instance(db, sealing);

        await within(
          audit.context.run(CONTEXT, async () => {
            await db.transaction((tx) => audit.log.RoleChanged(roleChange(tx)));
            await audit.log.Imported(imported(new Date()));
          }),
          8_000,
        );
      },
    );

    it('makes a burst of first writes as large as the pool', async () => {
      const db = await fresh(database, { poolSize: 3 });
      const audit = instance(db);

      await within(
        audit.context.run(CONTEXT, () =>
          Promise.all(
            [1, 2, 3].map((i) =>
              db.transaction((tx) => audit.log.RoleChanged(roleChange(tx, `role_${i}`))),
            ),
          ),
        ),
        8_000,
      );
    });

    it.each(['deferred', 'inline'] as const)(
      'makes many writes at once for the same people, sealing %s',
      async (sealing) => {
        const db = await fresh(database, { poolSize: 10 });
        const audit = instance(db, sealing);

        await audit.context.run(SYSTEM, () =>
          Promise.all(
            Array.from({ length: 60 }, (_, i) =>
              db.transaction((tx) => audit.log.RoleChanged(person(`usr_${i % 4}`, tx))),
            ),
          ),
        );

        while ((await audit.seal()).more) {
          // Seal the rest.
        }

        const report = await audit.verify({ tenantId: CONTEXT.tenantId });

        expect(report).toMatchObject({ ok: true, checked: 60 });
      },
    );

    it('does not deadlock two transactions that create keys for new people in opposite order', async () => {
      const db = await fresh(database);
      const audit = instance(db);

      await audit.context.run(CONTEXT, () =>
        db.transaction((tx) => audit.log.RoleChanged(roleChange(tx))),
      );
      await within(
        audit.context.run(SYSTEM, () =>
          Promise.all([
            writeTwo(db, audit, ['usr_a', 'usr_b']),
            writeTwo(db, audit, ['usr_b', 'usr_a']),
          ]),
        ),
        15_000,
      );

      const [keys] = await db.pool.query<RowDataPacket[]>(
        "select subject_id, count(*) as live from auditeur_keys where scope = 'subject' and subject_id in ('usr_a', 'usr_b') and destroyed_at is null group by 1 order by 1",
      );

      expect(keys).toEqual([
        { subject_id: 'usr_a', live: 1 },
        { subject_id: 'usr_b', live: 1 },
      ]);
    });

    it('does not make the first writes of different tenants wait for each other', async () => {
      const db = await fresh(database);
      const audit = instance(db);
      const holding = gate();

      // The app's transactions run at MySQL's default, repeatable read, which locks gaps.
      function first(tenant: string, tx: unknown) {
        return audit.context.run({ ...SYSTEM, tenantId: tenant }, () =>
          audit.log.RoleChanged(person(`usr_${tenant}`, tx)),
        );
      }

      const writing = db.transaction(async (tx) => {
        await first('tenant_b', tx);
        await holding.opened;
      });

      await sleep(300);

      for (const tenant of ['tenant_a', 'tenant_c']) {
        await within(
          db.transaction((tx) => first(tenant, tx)),
          3_000,
        );
      }

      holding.open();
      await writing;

      for (let round = 0; round < 10; round++) {
        await Promise.all(
          [1, 2, 3, 4].map((i) => db.transaction((tx) => first(`new_${i}_${round}`, tx))),
        );
      }
    });

    it('purges many separate ranges without reading the whole chain for each', async () => {
      const db = await fresh(database);
      const COUNT = 20_000;

      // Every second entry is past its retention, so each is a range of its own.
      const connection = await db.pool.getConnection();

      await connection.query('set session cte_max_recursion_depth = 100000');
      await connection.query(
        `insert into auditeur_events (tenant_id, id, recorded_at, format, body, body_hash, action, actor_type, outcome, changed_fields)
         with recursive n (i) as (select 1 union all select i + 1 from n where i < ${COUNT})
         select 't', concat('e', i), now(3), 1, '{}', '', 'a.b', 'system', 'success', '[]' from n`,
      );
      await connection.query(
        `insert into auditeur_seals (tenant_id, sequence, event_id, prev_hash, hash)
         with recursive n (i) as (select 1 union all select i + 1 from n where i < ${COUNT})
         select 't', i, concat('e', i), if(i = 1, null, 'x'), 'x' from n`,
      );
      const ranges = Array.from({ length: COUNT / 2 }, (_, i) => [2 * i + 1, 2 * i + 1]);

      await connection.query(
        "insert into auditeur_purges (tenant_id, purge_id, tier, `before`, ranges, count, created_at, key_id, signature) values ('t', 'p', 'short', now(3), ?, ?, now(3), 'k', '')",
        [JSON.stringify(ranges), ranges.length],
      );
      connection.release();

      const exec = db.driver.pool;
      const ctx: Ctx = { dialect: MYSQL, exec, run: (op, params) => MYSQL.run(exec, op, params) };
      const { deleted } = await within(MYSQL.purge(ctx, { tenantId: 't', purgeId: 'p' }), 15_000);

      expect(deleted).toBe(ranges.length);
    });

    it('does not deadlock two transactions that insert directory rows in opposite order', async () => {
      const db = await fresh(database);
      const audit = instance(db);

      await audit.context.run(SYSTEM, async () => {
        for (const user of ['usr_a', 'usr_b']) {
          await db.transaction((tx) =>
            audit.log.RoleChanged({ ...person(user, tx), affectedUser: { id: user } }),
          );
        }
      });
      await within(
        audit.context.run(SYSTEM, () =>
          Promise.all([
            writeTwo(db, audit, ['usr_a', 'usr_b']),
            writeTwo(db, audit, ['usr_b', 'usr_a']),
          ]),
        ),
        15_000,
      );
    });

    it('does not make a write wait when its directory rows are stored already', async () => {
      const db = await fresh(database);
      const audit = instance(db);
      const holding = gate();

      await audit.context.run(SYSTEM, async () => {
        await db.transaction((tx) => audit.log.RoleChanged(person('usr_known', tx)));

        const writing = db.transaction(async (tx) => {
          await audit.log.RoleChanged(person('usr_known', tx));
          await holding.opened;
        });

        await sleep(300);
        await within(
          db.transaction((tx) => audit.log.RoleChanged(person('usr_known', tx))),
          3_000,
        );
        holding.open();
        await writing;
      });
    });

    it('stores one entry when two transactions write the same idempotency key', async () => {
      const db = await fresh(database);
      const audit = instance(db);
      const holding = gate();

      const [first, second] = await audit.context.run(CONTEXT, async () => {
        const one = db.transaction(async (tx) => {
          const entry = await audit.log.RoleChanged({ ...roleChange(tx), idempotencyKey: 'k' });

          await holding.opened;

          return entry;
        });

        await sleep(300);

        const other = db.transaction((tx) =>
          audit.log.RoleChanged({ ...roleChange(tx), idempotencyKey: 'k' }),
        );

        await sleep(300);
        holding.open();

        return Promise.all([one, other]);
      });

      expect(second!.id).toBe(first!.id);
    });

    it('gives the error code of a failed insert as code', async () => {
      const db = await fresh(database);
      const audit = instance(db);

      await audit.health();

      const locker = await db.pool.getConnection();

      await locker.query('lock tables auditeur_events write');

      const failure = await audit.context
        .run(CONTEXT, () =>
          db.transaction(async (tx) => {
            await tx.query('set session lock_wait_timeout = 1');

            return audit.log.RoleChanged(roleChange(tx));
          }),
        )
        .catch((error: unknown) => error);

      await locker.query('unlock tables');
      locker.release();

      expect(failure).toMatchObject({ name: 'AuditAdapterError', code: 'ER_LOCK_WAIT_TIMEOUT' });
    });

    it('stores one purge record when two purge jobs run at once', async () => {
      const db = await fresh(database);
      const audit = await purging(db);

      await audit.context.run(SYSTEM, async () => {
        for (let i = 0; i < 5; i++) {
          await audit.log.Imported(imported(new Date(Date.now() - 90 * DAY)));
        }

        await audit.seal();

        const runs = await Promise.all([audit.purge(), audit.purge()]);

        expect(runs.map((run) => run.tiers[0]!.deleted).sort()).toEqual([0, 5]);
      });

      const [records] = await db.pool.query<RowDataPacket[]>('select 1 from auditeur_purges');

      expect(records).toHaveLength(1);
      expect(await audit.verify({ tenantId: CONTEXT.tenantId })).toMatchObject({ ok: true });
    });

    it('keeps the key of a person who is written while the purge cleans up', async () => {
      const db = await fresh(database);
      const audit = await purging(db);
      const returning = gate();

      await audit.context.run(SYSTEM, async () => {
        await audit.log.Imported(imported(new Date(Date.now() - 90 * DAY)));
        await audit.seal();

        const writing = db.transaction(async (tx) => {
          await audit.log.Imported(imported(new Date(), tx));
          await returning.opened;
        });

        await sleep(300);

        const purge = audit.purge();

        await sleep(700);
        returning.open();
        await Promise.all([writing, purge]);
        await audit.seal();

        const { entries } = await audit.query({ filter: 'action:billing.imported' });

        expect(entries.map((item) => item.affectedUser)).toEqual([SAM]);
      });
    });

    it('keeps the first key of a person, created while the purge cleans up', async () => {
      const db = await fresh(database);
      const audit = await purging(db);
      const committing = gate();

      await audit.context.run(SYSTEM, async () => {
        // Named by ID only, so there is no personal data and no key.
        await audit.log.Imported({
          occurredAt: new Date(Date.now() - 90 * DAY).toISOString(),
          affectedUser: { id: SAM.id },
          metadata: {},
        });
        await audit.seal();

        const writing = db.transaction(async (tx) => {
          await audit.log.Imported(imported(new Date(), tx));
          await committing.opened;
        });

        await sleep(300);

        const purge = audit.purge();

        await sleep(700);
        committing.open();
        await within(Promise.all([writing, purge]), 15_000);
        await audit.seal();

        const { entries } = await audit.query({ filter: 'action:billing.imported' });

        expect(entries.map((item) => item.affectedUser)).toEqual([SAM]);
      });
    });

    it('cleans up after a big purge without locking the keys of anyone else', async () => {
      const db = await fresh(database);
      const people = Array.from({ length: 3000 }, (_, i) => `usr_${String(i).padStart(4, '0')}`);
      const listed = JSON.stringify(people.slice(0, 1000));
      const inUse = await db.pool.getConnection();

      // MySQL goes on taking the table for an empty one, as it may for a while after many writes.
      await db.pool.query('alter table auditeur_keys stats_auto_recalc = 0');
      await db.pool.query(
        "insert into auditeur_keys (tenant_id, kid, scope, subject_id, kek_id, wrapped) select 't', concat('k_', x.id), 'subject', x.id, 'kek', x'00' from json_table(?, '$[*]' columns (id varchar(64) path '$')) x",
        [JSON.stringify(people)],
      );

      await inUse.beginTransaction();
      await inUse.query(
        "select kid from auditeur_keys where tenant_id = 't' and kid = 'k_usr_2999' for update",
      );

      const deleting = db.driver.transaction(async (exec) => {
        await exec.query('set innodb_lock_wait_timeout = 2', []);
        await MYSQL.run(exec, KEYS('forget_subjects'), ['t', listed]);
        await MYSQL.run(exec, KEYS('forget_entries'), ['t', listed]);
      });

      await expect(deleting).resolves.toBeUndefined();
      await inUse.rollback();
      inUse.release();

      const [rows] = await db.pool.query<RowDataPacket[]>(
        'select count(*) as n from auditeur_keys',
      );

      expect(rows[0]!.n).toBe(2000);
    });

    it('does not deadlock the purge cleanup with a transaction that writes for two of its people', async () => {
      const db = await fresh(database);
      const audit = await purging(db);
      const second = gate();

      await audit.context.run(SYSTEM, async () => {
        const old = new Date(Date.now() - 90 * DAY);

        await audit.log.Imported(imported(old));
        await audit.log.Imported(imported(old, undefined, ZOE));
        await audit.seal();

        const writing = db.transaction(async (tx) => {
          await audit.log.Imported(imported(new Date(), tx));
          await second.opened;
          await audit.log.Imported(imported(new Date(), tx, ZOE));
        });

        await sleep(300);

        const purge = audit.purge();

        await sleep(700);
        second.open();
        await within(Promise.all([writing, purge]), 15_000);
        await audit.seal();

        const { entries } = await audit.query({ filter: 'action:billing.imported' });

        expect(entries.map((item) => item.affectedUser?.name).sort()).toEqual(['Sam', 'Zoe']);
      });
    });

    it('does not bring an erased person back into the email directory when an older outbox entry is copied', async () => {
      const app = await fresh(database, { storage: 'app' });
      const log = await fresh(database, { storage: 'log' });
      const appAdapter = mysqlAdapter(app.driver);
      let hidden = false;
      const audit = auditeur({
        database: {
          ...appAdapter,
          intake: (options: { limit: number }) =>
            hidden ? Promise.resolve([]) : appAdapter.intake!(options),
          destroySubjectKeys(tenantId: string, subjectId: string) {
            hidden = false;

            return appAdapter.destroySubjectKeys!(tenantId, subjectId);
          },
        },
        storage: { log: mysqlAdapter(log.driver) },
        events: { RoleChanged },
        keys: { kek: KEK },
      });

      await audit.context.run(SYSTEM, async () => {
        await app.transaction((tx) => audit.log.RoleChanged(roleChange(tx, 'one')));
        await audit.forward();
        await app.transaction((tx) => audit.log.RoleChanged(roleChange(tx, 'two')));

        hidden = true;
        await audit.erase({ subjectId: 'usr_ada' });
        await audit.forward();
      });

      const [rows] = await log.pool.query<RowDataPacket[]>(
        "select 1 from auditeur_subjects where subject_id = 'usr_ada'",
      );

      expect(rows).toEqual([]);
    });
  });
});
