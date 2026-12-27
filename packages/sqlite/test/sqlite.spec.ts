import { createClient } from '@libsql/client';
import {
  AuditConfigError,
  auditeur,
  defineEvent,
  generateKek,
  generateSigningKey,
  pii,
} from 'auditeur';
import { TABLES } from 'auditeur/sql';
import { sql as drizzleSql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/libsql';
import { afterEach, describe, expect, it } from 'vitest';
import * as z from 'zod';
import type { Ctx, SqlDriver } from 'auditeur/sql';
import { sqliteAdapter } from '~/adapter/sqlite-adapter.ts';
import { SQLITE } from '~/adapter/sqlite-dialect.ts';
import { drizzleAdapter, drizzleDriver } from '~/drizzle/drizzle-adapter.ts';
import { libsqlAdapter, libsqlDriver } from '~/libsql/libsql-adapter.ts';
import { waitingClient } from '~/libsql/waiting-client.ts';
import { migrate } from '~/migrate.ts';
import { SCHEMA_VERSION } from '~/sql/schema.ts';
import { scratch } from './support/databases.ts';
import { CONTEXT, EVENTS, roleChange, RoleChanged } from './support/events.ts';
import type { Scratch, ScratchOptions } from './support/databases.ts';

const open: Scratch[] = [];
const KEK = generateKek();
const DAY = 86_400_000;
const SYSTEM = { ...CONTEXT, actor: { type: 'system' as const, name: 'job' } };
const SAM = { id: 'usr_sam', email: 'sam@example.com', name: 'Sam' };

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

async function fresh(options: ScratchOptions = {}): Promise<Scratch> {
  const db = await scratch(options);

  open.push(db);

  return db;
}

function instance(db: Scratch, sealing: 'deferred' | 'inline' = 'deferred') {
  const database = sqliteAdapter(db.driver);

  return {
    database,
    audit: auditeur({
      database,
      events: { ...EVENTS, Imported },
      keys: { kek: KEK },
      sealing,
    }),
  };
}

async function count(db: Scratch, table: string): Promise<number> {
  const { rows } = await db.client.execute(`select count(*) as n from ${table}`);

  return Number(rows[0]!.n);
}

async function purging(db: Scratch) {
  return auditeur({
    database: sqliteAdapter(db.driver),
    events: { Imported },
    keys: { kek: KEK },
    signing: { current: { keyId: 'sig_1', privateKey: await generateSigningKey() } },
    retention: { tiers: { short: '30d' }, default: 'short' },
  });
}

function imported(daysAgo: number) {
  return {
    occurredAt: new Date(Date.now() - daysAgo * DAY).toISOString(),
    affectedUser: SAM,
    metadata: { contact: SAM.email },
  };
}

describe('SQLite', () => {
  it('writes an entry through auditeur, with keys, subject refs, the directory and the queue', async () => {
    const db = await fresh();
    const { audit } = instance(db);

    await audit.context.run(CONTEXT, () =>
      db.transaction((tx) => audit.log.RoleChanged(roleChange(tx))),
    );

    const { rows } = await db.client.execute(
      'select cast(body as text) as body from auditeur_events',
    );

    expect(rows[0]!.body).not.toContain('example.com');
    expect(rows[0]!.body).not.toContain('203.0.113.7');
    expect(await count(db, 'auditeur_subject_refs')).toBe(4);
    expect(await count(db, 'auditeur_subjects')).toBe(2);
    expect(await count(db, 'auditeur_keys')).toBe(3);

    expect(await count(db, 'auditeur_pending')).toBe(1);
  });

  it('refuses UPDATE, DELETE and REPLACE on entries and seals', async () => {
    const db = await fresh();
    const { audit } = instance(db);

    await audit.context.run(CONTEXT, () => audit.deny.ExportDenied({ reason: 'no' }));
    await audit.seal();

    for (const table of ['auditeur_events', 'auditeur_seals']) {
      const columns = await db.client.execute(
        `select group_concat(name) as names from pragma_table_info('${table}')`,
      );
      const names = String(columns.rows[0]!.names);

      for (const sql of [
        `update ${table} set tenant_id = 'x'`,
        `delete from ${table}`,
        `insert or replace into ${table} (${names}) select ${names} from ${table}`,
      ]) {
        await expect(db.client.execute(sql)).rejects.toThrow(/insert-only/);
      }
    }
  });

  it('undoes a failed write, so the app can catch the error and commit', async () => {
    const db = await fresh();
    const { audit } = instance(db);

    await audit.health();
    await db.client.execute('create table app_rows (id integer primary key)');
    // Fails after the entry itself is in.
    await db.client.execute(
      "create trigger refuse before insert on auditeur_subject_refs begin select raise(abort, 'refused'); end",
    );

    await db.transaction(async (tx) => {
      await tx.execute('insert into app_rows values (1)');
      await expect(
        audit.context.run(CONTEXT, () => audit.log.RoleChanged(roleChange(tx))),
      ).rejects.toThrow(/refused/);
    });

    expect(await count(db, 'app_rows')).toBe(1);
    expect(await count(db, 'auditeur_events')).toBe(0);
    expect(await count(db, 'auditeur_pending')).toBe(0);
  });

  it('reports what is wrong with the tables, and refuses to write until it is fixed', async () => {
    const db = await fresh();
    const { database, audit } = instance(db);

    expect((await database.health()).problems).toEqual([]);

    await db.client.execute('drop trigger auditeur_events_no_update');
    await db.client.execute('drop trigger auditeur_holds_release_only');

    expect((await database.health()).problems).toEqual([
      "auditeur_events has no auditeur_events_no_update trigger: apply Auditeur's triggers (auditeur generate)",
      "auditeur_holds has no auditeur_holds_release_only trigger: apply Auditeur's triggers (auditeur generate)",
    ]);
    await db.client.execute(
      "create trigger auditeur_holds_release_only before update on auditeur_holds begin select raise(abort, 'no'); end",
    );
    await expect(
      audit.context.run(CONTEXT, () => audit.deny.ExportDenied({ reason: 'no' })),
    ).rejects.toThrow(AuditConfigError);

    await db.client.execute(
      "create trigger auditeur_events_no_update before update on auditeur_events begin select raise(abort, 'no'); end",
    );
    await db.client.execute(
      `update auditeur_meta set value = '${SCHEMA_VERSION + 1}' where key = 'schema_version'`,
    );

    expect((await database.health()).problems).toEqual([
      `The tables are at schema version ${SCHEMA_VERSION + 1}, newer than this package knows (${SCHEMA_VERSION}): upgrade @auditeur/sqlite`,
    ]);
  });

  it('reports missing tables and a file that is not in WAL mode', async () => {
    const db = await fresh({ migrate: false });
    const { problems } = await sqliteAdapter(db.driver).health();

    expect(problems[0]).toMatch(/in delete journal mode/);
    expect(problems).toContain("auditeur_events is missing: apply Auditeur's migrations");
    expect(problems).toHaveLength(Object.keys(TABLES).length + 1);
  });

  it('migrates once, also when several deploys start at once', async () => {
    const db = await fresh({ migrate: false });
    const drivers = [1, 2, 3].map(() => {
      const client = createClient({ url: db.url });

      return { client, driver: libsqlDriver(client) as SqlDriver<unknown> };
    });
    const runs = await Promise.all(drivers.map(({ driver }) => migrate(driver)));

    for (const { client } of drivers) client.close();

    expect(runs.map((run) => run.from).sort()).toEqual([0, SCHEMA_VERSION, SCHEMA_VERSION]);
    expect((await sqliteAdapter(db.driver).health()).problems).toEqual([]);
  });

  it('works on an in-memory database, which has one connection', async () => {
    const client = createClient({ url: ':memory:' });

    await migrate(libsqlDriver(client) as SqlDriver<unknown>);

    const audit = auditeur({
      database: libsqlAdapter(client),
      events: EVENTS,
      keys: { kek: KEK },
    });

    await audit.context.run(CONTEXT, async () => {
      const tx = await client.transaction('write');

      await audit.log.RoleChanged(roleChange(tx));
      await tx.commit();
      await audit.deny.ExportDenied({ reason: 'no' });
    });
    await audit.seal();

    expect(await audit.verify({ tenantId: CONTEXT.tenantId })).toMatchObject({
      ok: true,
      checked: 2,
    });
    client.close();
  });

  it.each(['deferred', 'inline'] as const)(
    'makes many writes at once for the same people, sealing %s',
    async (sealing) => {
      const db = await fresh();
      const { audit } = instance(db, sealing);

      await audit.context.run(SYSTEM, () =>
        Promise.all(Array.from({ length: 60 }, () => audit.log.Imported(imported(0)))),
      );

      while ((await audit.seal()).more) {
        // Seal the rest.
      }

      expect(await audit.verify({ tenantId: CONTEXT.tenantId })).toMatchObject({
        ok: true,
        checked: 60,
      });
      // One for the person and one for the tenant: they all share them.
      expect(await count(db, "auditeur_keys where scope <> 'entry'")).toBe(2);
    },
  );

  it('commits on a connection that @libsql/client spoiled by finding the file busy', async () => {
    const db = await fresh();
    const client = createClient({ url: db.url });
    const holder = await db.client.transaction('write');

    await holder.execute("insert into auditeur_meta values ('busy', '1')");
    await expect(client.transaction('write')).rejects.toThrow(/locked/);
    await holder.commit();

    const audit = auditeur({
      database: libsqlAdapter(client),
      events: EVENTS,
      keys: { kek: KEK },
    });

    await audit.context.run(CONTEXT, () => audit.deny.ExportDenied({ reason: 'no' }));
    client.close();

    expect(await count(db, 'auditeur_events')).toBe(1);
  });

  it('gives SQLITE_BUSY as code when an in-memory database is busy too', async () => {
    const client = createClient({ url: ':memory:' });
    const tx = await client.transaction('write');

    await expect(libsqlDriver(client).transaction(async () => undefined)).rejects.toMatchObject({
      name: 'AuditAdapterError',
      code: 'SQLITE_BUSY',
    });
    tx.close();
    client.close();
  });

  it('does not migrate a file it cannot put in WAL mode, because it stays busy', async () => {
    const db = await fresh({ migrate: false });

    await db.client.execute('create table app_rows (n integer)');

    const holder = createClient({ url: db.url });
    const tx = await holder.transaction('write');

    await tx.execute('insert into app_rows values (1)');

    const migrating = migrate(db.driver as SqlDriver<unknown>).then(
      () => null,
      (error: unknown) => error,
    );

    await new Promise((resolve) => setTimeout(resolve, 5500));
    await tx.commit();
    holder.close();

    expect(await migrating).toMatchObject({ code: 'SQLITE_BUSY' });
    expect(await migrate(db.driver as SqlDriver<unknown>)).toEqual({ from: 0, to: SCHEMA_VERSION });
    expect((await sqliteAdapter(db.driver).health()).problems).toEqual([]);
  });

  it('says which database to use for a read of entries on the app side of split storage', async () => {
    const adapter = sqliteAdapter((await fresh({ storage: 'app' })).driver);

    await expect(adapter.getById('t', 'e')).rejects.toThrow(/app database of split storage/);
    await expect(adapter.scan('t', { limit: 1 })).rejects.toThrow(/app database of split storage/);
  });

  it('makes the writes of a waiting client take turns, and loses none', async () => {
    const db = await fresh();
    const client = waitingClient(createClient({ url: db.url, timeout: 5000 }));
    const orm = drizzle({ client });
    let ticks = 0;
    const timer = setInterval(() => (ticks += 1), 10);

    await client.execute('create table app_rows (id integer primary key, n integer)');
    await Promise.all(
      Array.from({ length: 30 }, async (_, i) => {
        await client.execute({ sql: 'insert into app_rows (n) values (?)', args: [i] });
        await client.batch([{ sql: 'insert into app_rows (n) values (?)', args: [i] }]);
        await orm.transaction(async (tx) => {
          await tx.run(drizzleSql`insert into app_rows (n) values (${i})`);
          await new Promise((resolve) => setTimeout(resolve, 5));
        });
      }),
    );
    clearInterval(timer);
    client.close();

    expect(await count(db, 'app_rows')).toBe(90);
    // The client's `timeout` would stop the whole process while it waits.
    expect(ticks).toBeGreaterThan(10);
  });

  it('lets a waiting client read while another transaction is writing', async () => {
    const db = await fresh();
    const client = waitingClient(db.client);
    const tx = await client.transaction('write');

    await tx.execute("insert into auditeur_meta values ('open', '1')");

    for (const read of [
      'select 1 as n',
      '-- a comment\n/* and another */ select 1 as n',
      'with x as (select 1 as n) select n from x',
      `with x as (select 'insert' as "delete", replace('1', '2', '3') as n) select 1 as n from x`,
    ]) {
      expect((await client.execute(read)).rows[0]!.n).toBe(1);
    }

    const version = client.execute('pragma user_version = 7');

    await new Promise((resolve) => setTimeout(resolve, 200));
    await tx.commit();
    await version;
    expect((await db.client.execute('pragma user_version')).rows[0]!.user_version).toBe(7);

    // More at once than the client has connections: each read waits for its turn.
    const reads = await Promise.all([
      ...Array.from({ length: 60 }, (_, i) =>
        client.execute(`insert into auditeur_meta values ('m${i}', '1')`),
      ),
      ...Array.from({ length: 10 }, () => client.execute('select 1 as n')),
    ]);

    expect(reads).toHaveLength(70);
    expect(await count(db, "auditeur_meta where key like 'm%' and value = '1'")).toBe(60);
  });

  it('purges many separate ranges without reading the whole chain for each', async () => {
    const db = await fresh();
    const COUNT = 20_000;

    await db.client.execute(
      `with recursive n (i) as (select 1 union all select i + 1 from n where i < ${COUNT})
       insert into auditeur_events (tenant_id, id, format, body, body_hash, action, actor_type, outcome, changed_fields)
       select 't', 'e' || i, 1, x'7b7d', '', 'a.b', 'system', 'success', '[]' from n`,
    );
    await db.client.execute(
      `with recursive n (i) as (select 1 union all select i + 1 from n where i < ${COUNT})
       insert into auditeur_seals (tenant_id, sequence, event_id, prev_hash, hash)
       select 't', i, 'e' || i, iif(i = 1, null, 'x'), 'x' from n`,
    );

    // Every second entry is past its retention, so each is a range of its own.
    const ranges = Array.from({ length: COUNT / 2 }, (_, i) => [2 * i + 1, 2 * i + 1]);

    await db.client.execute({
      sql: "insert into auditeur_purges (tenant_id, purge_id, tier, before, ranges, count, created_at, key_id, signature) values ('t', 'p', 'short', '', ?, ?, '', 'k', '')",
      args: [JSON.stringify(ranges), ranges.length],
    });

    const exec = db.driver.pool;
    const ctx: Ctx = { dialect: SQLITE, exec, run: (op, params) => SQLITE.run(exec, op, params) };
    const started = Date.now();

    expect(await SQLITE.purge(ctx, { tenantId: 't', purgeId: 'p' })).toMatchObject({
      deleted: ranges.length,
    });
    expect(Date.now() - started).toBeLessThan(5000);
  });

  it('says why a denial fails inside an open transaction, and how to fix it', async () => {
    const db = await fresh();
    const { audit } = instance(db);

    await db.transaction(async () => {
      await expect(
        audit.context.run(CONTEXT, () => audit.deny.ExportDenied({ reason: 'no' })),
      ).rejects.toMatchObject({
        name: 'AuditAdapterError',
        code: 'SQLITE_BUSY',
        message: expect.stringContaining('end yours before you call deny()'),
      });
    });
  });

  it('refuses a client or a database as tx', async () => {
    const db = await fresh();
    const orm = drizzle({ client: db.client });

    for (const [database, tx] of [
      [libsqlAdapter(db.client), db.client],
      [drizzleAdapter(orm), orm],
      [drizzleAdapter(orm), null],
    ] as const) {
      const audit = auditeur({ database: database as never, events: EVENTS, keys: { kek: KEK } });

      await expect(
        audit.context.run(CONTEXT, () => audit.log.RoleChanged(roleChange(tx))),
      ).rejects.toThrow();
    }

    expect(() => drizzleDriver({} as never)).toThrow(AuditConfigError);
    expect(await count(db, 'auditeur_events')).toBe(0);
  });

  it('filters actions by category with letter case, as every database does', async () => {
    const db = await fresh();
    const { database, audit } = instance(db);

    await audit.context.run(CONTEXT, () => audit.deny.ExportDenied({ reason: 'no' }));

    for (const [action, found] of [
      ['report.*', 1],
      ['REPORT.*', 0],
      ['repor_.*', 0],
      ['member.*', 0],
    ] as const) {
      expect(await database.count!(CONTEXT.tenantId, { action: [action] })).toBe(found);
      expect(await database.count!(CONTEXT.tenantId, { action: [action, 'x.*'] })).toBe(found);
    }
  });

  it('writes to the outbox in the app transaction, and forward() copies to the log database', async () => {
    const app = await fresh({ storage: 'app' });
    const log = await fresh({ storage: 'log' });
    const audit = auditeur({
      database: sqliteAdapter(app.driver),
      events: { RoleChanged },
      keys: { kek: KEK },
      storage: { log: sqliteAdapter(log.driver) },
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

    expect(await audit.health()).toMatchObject({ problems: [], outbox: { pending: 1 } });

    const runs = await Promise.all([audit.forward(), audit.forward(), audit.forward()]);

    expect(runs.reduce((sum, run) => sum + run.forwarded, 0)).toBe(1);
    expect(await count(app, 'auditeur_intake')).toBe(0);
    expect(await count(log, 'auditeur_events')).toBe(1);

    await audit.seal();
    expect(await audit.verify({ tenantId: CONTEXT.tenantId })).toMatchObject({ ok: true });

    await audit.context.run(SYSTEM, () => audit.erase({ subjectId: 'usr_ada' }));

    const { entries } = await audit.context.run(CONTEXT, () =>
      audit.query({ filter: 'action:member.role_changed' }),
    );

    expect(JSON.stringify(entries)).not.toContain('ada@example.com');
  });

  it('purges once when two jobs run at once, and lets nobody else delete entries', async () => {
    const db = await fresh();
    const audit = await purging(db);

    await audit.context.run(SYSTEM, async () => {
      for (const days of [90, 80, 70, 0]) await audit.log.Imported(imported(days));

      await audit.seal();

      const runs = await Promise.all([audit.purge(), audit.purge()]);

      expect(runs.map((run) => run.tiers[0]!.deleted).sort()).toEqual([0, 3]);
      await audit.seal();

      const { entries } = await audit.query({ filter: 'action:billing.imported' });

      expect(entries.map((entry) => entry.affectedUser)).toEqual([SAM]);
    });

    expect(await count(db, 'auditeur_purges')).toBe(1);
    await expect(db.client.execute('delete from auditeur_events')).rejects.toThrow(/insert-only/);
    expect(await audit.verify({ tenantId: CONTEXT.tenantId })).toMatchObject({ ok: true });
  });
});
