import { auditeur, defineEvent, generateKek, generateSigningKey, pii } from 'auditeur';
import { afterEach, describe, expect, it } from 'vitest';
import * as z from 'zod';
import { postgresAdapter } from '~/adapter/postgres-adapter.ts';
import { namesFor } from '~/sql/names.ts';
import { DATABASES, scratch } from './support/databases.ts';
import { CONTEXT, EVENTS, roleChange, RoleChanged } from './support/events.ts';
import type { Binding, Database, Scratch, ScratchOptions } from './support/databases.ts';

const open: Scratch[] = [];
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

type Auditor = ReturnType<typeof instance>['audit'];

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

const Imported = defineEvent('billing.imported', {
  source: 'external',
  affectedUser: 'required',
  standalone: true,
  metadata: z.object({ contact: z.string().optional() }),
  privacy: { 'metadata.contact': pii('affectedUser') },
});

const SAM = { id: 'usr_sam', email: 'sam@example.com', name: 'Sam' };
const DAY = 86_400_000;
const OPERATOR = { ...CONTEXT, actor: { type: 'system' as const, name: 'privacy' } };

function gate() {
  let release!: () => void;
  const opened = new Promise<void>((resolve) => (release = resolve));

  return { open: release, opened };
}

const SYSTEM = { ...CONTEXT, actor: { type: 'system' as const, name: 'job' } };

/** Creates the tenant's keys first, so the concurrent writes of a test meet only over the people's keys. */
async function warmUp(db: Scratch, audit: Auditor): Promise<void> {
  await audit.context.run(CONTEXT, () =>
    db.transaction((tx) => audit.log(RoleChanged, roleChange(tx))),
  );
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

const ZOE = { id: 'usr_zoe', email: 'zoe@example.com', name: 'Zoe' };

/** The app and log databases of split storage, and an instance on them. */
async function splitStorage(database: Database) {
  const app = await fresh(database, { storage: 'app' });
  const log = await fresh(database, { storage: 'log' });
  const appAdapter = postgresAdapter(app.driver, app.options);
  const outbox = {
    hidden: false,
    beforeDestroy: undefined as (() => Promise<unknown>) | undefined,
  };

  const audit = auditeur({
    database: {
      ...appAdapter,
      intake(options: { limit: number }) {
        return outbox.hidden ? Promise.resolve([]) : appAdapter.intake!(options);
      },
      async destroySubjectKeys(tenantId: string, subjectId: string) {
        const hook = outbox.beforeDestroy;

        outbox.beforeDestroy = undefined;
        await hook?.();

        return appAdapter.destroySubjectKeys!(tenantId, subjectId);
      },
    },
    storage: { log: postgresAdapter(log.driver, log.options) },
    events: [RoleChanged, Imported],
    keys: { kek: KEK },
    signing: { current: { keyId: 'sig_1', privateKey: await generateSigningKey() } },
    retention: { tiers: { short: '30d' }, default: 'short' },
  });

  return { app, log, audit, outbox };
}

async function rowsByPartition(db: Scratch): Promise<[string, number][]> {
  const { rows } = await db.admin.query(
    `select tableoid::regclass::text as part, count(*)::int as n from ${db.schema}.auditeur_events group by 1`,
  );

  return rows.map((row) => [row.part.replace(`${db.schema}.`, ''), row.n]);
}

/** Writes for one person, waits, then for another, in one transaction. */
function writeTwo(db: Scratch, audit: Auditor, people: [string, string]): Promise<void> {
  const [first, second] = people;

  return db.transaction(async (tx) => {
    await audit.log(RoleChanged, person(first, tx));
    await sleep(500);
    await audit.log(RoleChanged, person(second, tx));
  });
}

describe.skipIf(DATABASES.length === 0)('Postgres write safety', () => {
  describe.each(DATABASES)('$name', (database) => {
    describe.each<Binding>(['pg', 'drizzle'])('%s', (binding) => {
      it('makes the first write on a pool of one connection', async () => {
        const db = await fresh(database, { binding, poolSize: 1 });
        const { audit } = instance(db);

        await within(
          audit.context.run(CONTEXT, () =>
            db.transaction((tx) => audit.log(RoleChanged, roleChange(tx))),
          ),
          8_000,
        );
      }, 20_000);

      it('makes a burst of first writes as large as the pool', async () => {
        const db = await fresh(database, { binding, poolSize: 3 });
        const { audit } = instance(db);

        await within(
          audit.context.run(CONTEXT, () =>
            Promise.all(
              [1, 2, 3].map((i) =>
                db.transaction((tx) => audit.log(RoleChanged, roleChange(tx, `role_${i}`))),
              ),
            ),
          ),
          8_000,
        );
      }, 20_000);

      it('makes the first writes when a call outside a transaction checked the tables first', async () => {
        const db = await fresh(database, { binding, poolSize: 2 });
        const { audit } = instance(db);
        const { open: start, opened } = gate();
        const writes = audit.context.run(CONTEXT, () =>
          Promise.all(
            [1, 2].map((i) =>
              db.transaction(async (tx) => {
                await opened;
                await audit.log(RoleChanged, roleChange(tx, `role_${i}`));
              }),
            ),
          ),
        );

        await sleep(300);
        const seal = audit.seal();
        await sleep(100);
        start();

        await within(Promise.all([writes, seal]), 8_000);
      }, 20_000);

      it('makes the first inline-sealed write on a pool of one connection', async () => {
        const db = await fresh(database, { binding, poolSize: 1 });
        const { audit } = instance(db, 'inline');

        await within(
          audit.context.run(CONTEXT, () =>
            db.transaction((tx) => audit.log(RoleChanged, roleChange(tx))),
          ),
          8_000,
        );
      }, 20_000);

      it('does not deadlock two transactions that create keys for new people in opposite order', async () => {
        const db = await fresh(database, { binding });
        const { audit } = instance(db);

        await warmUp(db, audit);

        await within(
          audit.context.run(SYSTEM, () =>
            Promise.all([
              writeTwo(db, audit, ['usr_a', 'usr_b']),
              writeTwo(db, audit, ['usr_b', 'usr_a']),
            ]),
          ),
          15_000,
        );

        const keys = await db.admin.query(
          `select subject_id, count(*)::int as live from ${db.schema}.auditeur_keys
           where scope = 'subject' and subject_id in ('usr_a', 'usr_b') and destroyed_at is null
           group by 1 order by 1`,
        );

        expect(keys.rows).toEqual([
          { subject_id: 'usr_a', live: 1 },
          { subject_id: 'usr_b', live: 1 },
        ]);
      }, 30_000);

      it('does not deadlock inline-sealed transactions over a chain head and a new key', async () => {
        const db = await fresh(database, { binding });
        const { audit } = instance(db, 'inline');

        await warmUp(db, audit);
        await audit.context.run(SYSTEM, () =>
          db.transaction((tx) => audit.log(RoleChanged, person('usr_known', tx))),
        );

        await within(
          audit.context.run(SYSTEM, () =>
            Promise.all([
              writeTwo(db, audit, ['usr_known', 'usr_shared']),
              sleep(400).then(() =>
                db.transaction((tx) => audit.log(RoleChanged, person('usr_shared', tx))),
              ),
            ]),
          ),
          15_000,
        );
      }, 30_000);
    });

    describe.each<Binding>(['pg', 'drizzle'])('%s', (binding) => {
      it('gives the SQLSTATE of a failed insert as code', async () => {
        const db = await fresh(database, { binding });
        const { audit } = instance(db);
        const locker = await db.admin.connect();

        await audit.health();
        await locker.query('begin');
        await locker.query(`lock table ${db.schema}.auditeur_events in access exclusive mode`);

        const failure = await audit.context
          .run(CONTEXT, () =>
            db.transaction(async (tx) => {
              await db.driver.inTransaction(tx).query(`set local lock_timeout = '200ms'`, []);

              return audit.log(RoleChanged, roleChange(tx));
            }),
          )
          .catch((error: unknown) => error);

        await locker.query('rollback');
        locker.release();

        expect(failure).toMatchObject({ name: 'AuditAdapterError', code: '55P03' });
      }, 20_000);
    });

    it('stores one purge record when two purge jobs plan the same entries', async () => {
      const db = await fresh(database);
      const signing = { current: { keyId: 'sig_1', privateKey: await generateSigningKey() } };
      const retention = { tiers: { short: '30d' }, default: 'short' };
      const real = postgresAdapter(db.driver, db.options);

      const planned = gate();
      let plans = 0;

      const gated = {
        ...real,
        async planPurge(request: Parameters<typeof real.planPurge>[0]) {
          const plan = await real.planPurge(request);

          plans += 1;

          if (plans === 2) planned.open();

          await planned.opened;

          return plan;
        },
      };

      const writer = auditeur({
        database: real,
        events: [Imported],
        keys: { kek: KEK },
        signing,
        retention,
      });
      const old = new Date(Date.now() - 90 * DAY).toISOString();

      await writer.context.run(CONTEXT, async () => {
        for (let i = 0; i < 5; i++) {
          await writer.log(Imported, { occurredAt: old, affectedUser: { id: `usr_${i}` } });
        }

        await writer.seal();
      });

      const options = {
        database: gated,
        events: [Imported],
        keys: { kek: KEK },
        signing,
        retention,
      };

      const [one, other] = [auditeur(options), auditeur(options)];
      const [first, second] = await Promise.all([
        one.context.run(CONTEXT, () => one.purge()),
        other.context.run(CONTEXT, () => other.purge()),
      ]);
      const records = await db.admin.query(
        `select count(*)::int as n from ${db.schema}.auditeur_purges`,
      );
      const entries = await db.admin.query(
        `select count(*)::int as n from ${db.schema}.auditeur_events where action = 'audit_log.purged'`,
      );

      expect([first!.tiers[0]!.deleted, second!.tiers[0]!.deleted].sort()).toEqual([0, 5]);
      expect(records.rows[0].n).toBe(1);
      expect(entries.rows[0].n).toBe(1);
      expect(await writer.verify({ tenantId: CONTEXT.tenantId })).toMatchObject({ ok: true });
    }, 30_000);

    it('counts and holds the entries still in the outbox when it erases, with split storage', async () => {
      const { app, log, audit } = await splitStorage(database);
      const names = namesFor(log.schema);

      await audit.context.run(OPERATOR, async () => {
        await app.transaction((tx) => audit.log(RoleChanged, roleChange(tx, 'one')));
        await audit.forward();
        await audit.seal();
        await app.transaction((tx) => audit.log(RoleChanged, roleChange(tx, 'two')));

        const hold = await audit.hold({ filter: 'action:member.role_changed', reason: 'case 1' });

        await expect(audit.erase({ subjectId: 'usr_ada' })).rejects.toMatchObject({
          name: 'AuditHoldError',
          holdId: hold.holdId,
        });
        await audit.release({ holdId: hold.holdId });

        const { entriesAffected } = await audit.erase({ subjectId: 'usr_ada' });

        expect(entriesAffected).toBe(2);
      });

      await app.transaction((tx) =>
        audit.context.run(CONTEXT, () => audit.log(RoleChanged, roleChange(tx, 'later'))),
      );
      await audit.forward();

      const directory = await log.admin.query(
        `select subject_id from ${names.subjects} where subject_id = 'usr_ada'`,
      );

      expect(directory.rows.length).toBe(1);
    });

    it('counts an entry that reaches the outbox while it erases, with split storage', async () => {
      const { app, audit, outbox } = await splitStorage(database);

      await audit.context.run(OPERATOR, async () => {
        await app.transaction((tx) => audit.log(RoleChanged, roleChange(tx, 'one')));
        await audit.forward();
        await audit.seal();

        outbox.beforeDestroy = () =>
          app.transaction((tx) => audit.log(RoleChanged, roleChange(tx, 'late')));

        const { entriesAffected } = await audit.erase({ subjectId: 'usr_ada' });

        expect(entriesAffected).toBe(2);
      });
    }, 30_000);

    it('checks the holds against an entry that reaches the outbox while it erases, with split storage', async () => {
      const { app, audit, outbox } = await splitStorage(database);

      await audit.context.run(OPERATOR, async () => {
        await app.transaction((tx) => audit.log(RoleChanged, roleChange(tx, 'one')));
        await audit.forward();
        await audit.seal();

        const hold = await audit.hold({ filter: 'action:billing.imported', reason: 'case 2' });

        outbox.beforeDestroy = () =>
          app.transaction((tx) =>
            audit.log(Imported, {
              tx: tx as never,
              occurredAt: new Date().toISOString(),
              affectedUser: { id: 'usr_ada', email: 'ada@example.com', name: 'Ada' },
              metadata: {},
            }),
          );

        await expect(audit.erase({ subjectId: 'usr_ada' })).rejects.toMatchObject({
          name: 'AuditHoldError',
          holdId: hold.holdId,
        });

        const live = await app.admin.query(
          `select 1 from ${app.schema}.auditeur_keys where subject_id = 'usr_ada' and destroyed_at is null`,
        );

        expect(live.rows.length).toBe(1);
      });
    }, 30_000);

    it('keeps the key of a person who is written outside a transaction while the purge cleans up', async () => {
      const db = await fresh(database);
      const signing = { current: { keyId: 'sig_1', privateKey: await generateSigningKey() } };
      const real = postgresAdapter(db.driver, db.options);
      const options = {
        events: [Imported],
        keys: { kek: KEK },
        signing,
        retention: { tiers: { short: '30d' }, default: 'short' },
      };

      const audit = auditeur({ ...options, database: real });
      const held = gate();

      const writer = auditeur({
        ...options,
        database: {
          ...real,
          async insert(tx, rows, insertOptions) {
            await held.opened;

            return real.insert(tx, rows, insertOptions);
          },
        },
      });

      await audit.context.run(OPERATOR, async () => {
        await audit.log(Imported, imported(new Date(Date.now() - 90 * DAY)));
        await audit.seal();

        const writing = writer.context.run(OPERATOR, () =>
          writer.log(Imported, imported(new Date())),
        );

        await sleep(300);

        const purging = audit.purge();

        await sleep(700);
        held.open();
        await Promise.all([writing, purging]);
        await audit.seal();

        const { entries } = await audit.query({ filter: 'action:billing.imported' });

        expect(entries.map((item) => item.affectedUser)).toEqual([SAM]);
      });
    }, 30_000);

    describe.each<Binding>(['pg', 'drizzle'])('%s', (binding) => {
      it.each(['deferred', 'inline'] as const)(
        'writes outside a transaction on a pool of one connection, sealing %s',
        async (sealing) => {
          const db = await fresh(database, { binding, poolSize: 1 });
          const audit = auditeur({
            database: postgresAdapter(db.driver, db.options),
            events: [Imported],
            keys: { kek: KEK },
            sealing,
          });

          await within(
            audit.context.run(CONTEXT, async () => {
              await audit.log(Imported, imported(new Date()));
              await audit.log(Imported, imported(new Date()));
            }),
            8_000,
          );
        },
        20_000,
      );

      it('does not deadlock two transactions that insert directory rows in opposite order', async () => {
        const db = await fresh(database, { binding });
        const { audit } = instance(db);

        await warmUp(db, audit);
        await audit.context.run(SYSTEM, async () => {
          for (const user of ['usr_a', 'usr_b']) {
            await db.transaction((tx) =>
              audit.log(RoleChanged, { ...person(user, tx), affectedUser: { id: user } }),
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
      }, 30_000);

      it('does not make a write wait when its directory rows are stored already', async () => {
        const db = await fresh(database, { binding });
        const { audit } = instance(db);
        const holding = gate();

        await audit.context.run(SYSTEM, () =>
          db.transaction((tx) => audit.log(RoleChanged, person('usr_known', tx))),
        );

        const writing = audit.context.run(SYSTEM, () =>
          db.transaction(async (tx) => {
            await audit.log(RoleChanged, person('usr_new', tx));
            await holding.opened;
          }),
        );

        await sleep(300);
        await within(
          audit.context.run(SYSTEM, () =>
            db.transaction((tx) => audit.log(RoleChanged, person('usr_known', tx))),
          ),
          3_000,
        );
        holding.open();
        await writing;
      }, 30_000);
    });

    it('does not bring an erased person back into the email directory when an older outbox entry is copied', async () => {
      const { app, log, audit, outbox } = await splitStorage(database);
      const names = namesFor(log.schema);

      await audit.context.run(OPERATOR, async () => {
        await app.transaction((tx) => audit.log(RoleChanged, roleChange(tx, 'one')));
        await audit.forward();
        await app.transaction((tx) => audit.log(RoleChanged, roleChange(tx, 'two')));

        outbox.hidden = true;
        outbox.beforeDestroy = async () => {
          outbox.hidden = false;
        };
        await audit.erase({ subjectId: 'usr_ada' });
        await audit.forward();
      });

      expect(
        (await log.admin.query(`select 1 from ${names.subjects} where subject_id = 'usr_ada'`))
          .rows,
      ).toEqual([]);
    });

    it('keeps the key of a person who is written while the purge cleans up', async () => {
      const db = await fresh(database);
      const signing = { current: { keyId: 'sig_1', privateKey: await generateSigningKey() } };
      const audit = auditeur({
        database: postgresAdapter(db.driver, db.options),
        events: [Imported],
        keys: { kek: KEK },
        signing,
        retention: { tiers: { short: '30d' }, default: 'short' },
      });
      const returning = gate();

      await audit.context.run(OPERATOR, async () => {
        await audit.log(Imported, imported(new Date(Date.now() - 90 * DAY)));
        await audit.seal();

        const writing = db.transaction(async (tx) => {
          await audit.log(Imported, imported(new Date(), tx));
          await returning.opened;
        });

        await sleep(300);

        const purging = audit.purge();

        await sleep(700);
        returning.open();
        await Promise.all([writing, purging]);
        await audit.seal();

        const { entries } = await audit.query({ filter: 'action:billing.imported' });

        expect(entries.map((item) => item.affectedUser)).toEqual([SAM]);
      });
    }, 30_000);

    it('does not deadlock the purge cleanup with a transaction that writes for two of its people', async () => {
      const db = await fresh(database);
      const audit = auditeur({
        database: postgresAdapter(db.driver, db.options),
        events: [Imported],
        keys: { kek: KEK },
        signing: { current: { keyId: 'sig_1', privateKey: await generateSigningKey() } },
        retention: { tiers: { short: '30d' }, default: 'short' },
      });
      const second = gate();

      await audit.context.run(OPERATOR, async () => {
        const old = new Date(Date.now() - 90 * DAY);

        await audit.log(Imported, imported(old));
        await audit.log(Imported, imported(old, undefined, ZOE));
        await audit.seal();

        // Sam's key first, then, once the cleanup has started, Zoe's.
        const writing = db.transaction(async (tx) => {
          await audit.log(Imported, imported(new Date(), tx));
          await second.opened;
          await audit.log(Imported, imported(new Date(), tx, ZOE));
        });

        await sleep(300);

        const purging = audit.purge();

        await sleep(700);
        second.open();
        await within(Promise.all([writing, purging]), 15_000);
        await audit.seal();

        const { entries } = await audit.query({ filter: 'action:billing.imported' });

        expect(entries.map((item) => item.affectedUser?.name).sort()).toEqual(['Sam', 'Zoe']);
      });
    }, 30_000);

    it('keeps the key of a person who is written while the purge cleans up, with split storage', async () => {
      const { app, audit } = await splitStorage(database);
      const returning = gate();

      await audit.context.run(OPERATOR, async () => {
        await app.transaction((tx) =>
          audit.log(Imported, imported(new Date(Date.now() - 90 * DAY), tx)),
        );
        await audit.forward();
        await audit.seal();

        const writing = app.transaction(async (tx) => {
          await audit.log(Imported, imported(new Date(), tx));
          await returning.opened;
        });

        await sleep(300);

        const purging = audit.purge();

        await sleep(700);
        returning.open();
        await Promise.all([writing, purging]);
        await audit.forward();
        await audit.seal();

        const { entries } = await audit.query({ filter: 'action:billing.imported' });

        expect(entries.map((item) => item.affectedUser)).toEqual([SAM]);
      });
    }, 30_000);

    it('creates the month partition after a missed run, moving the entries written meanwhile', async () => {
      const db = await fresh(database, { partition: 'monthly' });
      const { audit } = instance(db);
      const events = `${db.schema}.auditeur_events`;
      const months = await db.admin.query(
        `select c.relname from pg_inherits i join pg_class c on c.oid = i.inhrelid
         where i.inhparent = '${events}'::regclass and c.relname <> 'auditeur_events_default'`,
      );

      for (const month of months.rows) {
        await db.admin.query(`drop table ${db.schema}.${month.relname}`);
      }

      await warmUp(db, audit);
      await warmUp(db, audit);

      expect(await rowsByPartition(db)).toEqual([['auditeur_events_default', 2]]);

      await db.admin.query(`select ${db.schema}.auditeur_create_partitions()`);

      expect((await rowsByPartition(db)).map(([part]) => part)).toEqual([
        expect.stringMatching(/^auditeur_events_\d{4}_\d{2}$/),
      ]);

      await warmUp(db, audit);
      await audit.seal();

      const rows = await db.admin.query(`select count(*)::int as n from ${events}`);

      expect(rows.rows[0].n).toBe(3);
      expect(await audit.verify({ tenantId: CONTEXT.tenantId })).toMatchObject({ ok: true });
    }, 30_000);
  });
});
