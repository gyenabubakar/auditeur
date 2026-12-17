import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { auditeur, generateKek, generateSigningKey, importSigningKey } from 'auditeur';
import { afterEach, describe, expect, it } from 'vitest';
import { postgresAdapter } from '~/adapter/postgres-adapter.ts';
import type { Io } from '~/cli/commands.ts';
import { run } from './support/cli.ts';
import { DATABASES, scratch } from './support/databases.ts';
import { CONTEXT, EVENTS, roleChange } from './support/events.ts';
import type { Scratch } from './support/databases.ts';

const open: Scratch[] = [];

afterEach(async () => {
  await Promise.all(open.splice(0).map((db) => db.close()));
});

function io(db: Scratch, stop?: Promise<void>): Io & { lines: string[] } {
  const lines: string[] = [];

  return {
    lines,
    out: (text) => lines.push(...text.split('\n').filter((line) => line !== '')),
    err: (text) => lines.push(text),
    connect: async () => ({ driver: db.driver, close: async () => undefined }),
    readFile: (path) => readFile(path, 'utf8'),
    env: { DATABASE_URL: 'postgres://from-env' },
    stopSignal: () => stop ?? new Promise(() => undefined),
  };
}

describe.skipIf(DATABASES.length === 0)('the CLI on Postgres', () => {
  describe.each(DATABASES)('$name', (database) => {
    it('migrates, reports health, and seals', async () => {
      const db = await scratch(database, { binding: 'pg', placement: 'schema', migrate: false });

      open.push(db);

      const cli = io(db);
      const schema = ['--schema', db.schema];

      expect(await run(['health', ...schema], cli)).toBe(1);
      expect(await run(['migrate', ...schema], cli)).toBe(0);
      expect(await run(['migrate', ...schema], cli)).toBe(0);
      expect(cli.lines.slice(-2)).toEqual([
        'Migrated from schema version 0 to 1.',
        'Already at schema version 1.',
      ]);

      const audit = auditeur({
        database: postgresAdapter(db.driver, db.options),
        events: EVENTS,
        keys: { kek: generateKek() },
      });

      await audit.context.run(CONTEXT, async () => {
        for (const role of ['a', 'b', 'c']) {
          await db.transaction((tx) => audit.log.RoleChanged(roleChange(tx, role)));
        }
      });

      cli.lines.length = 0;

      expect(await run(['health', ...schema], cli)).toBe(0);
      expect(cli.lines[0]).toBe('Unsealed entries: 3');
      expect(cli.lines.at(-1)).toBe('Tables: ok');

      expect(await run(['seal', ...schema, '--limit', '2'], cli)).toBe(0);
      expect(cli.lines.at(-1)).toBe('Sealed 2 entries.');
      expect(await run(['seal', ...schema, '--tenant', CONTEXT.tenantId], cli)).toBe(0);
      expect(cli.lines.at(-1)).toBe('Sealed 1 entry.');
    });

    it('keeps sealing with --watch until stopped', async () => {
      const db = await scratch(database, { binding: 'pg', placement: 'schema' });

      open.push(db);

      let stop!: () => void;
      const stopped = new Promise<void>((resolve) => {
        stop = resolve;
      });
      const cli = io(db, stopped);
      const watching = run(['seal', '--schema', db.schema, '--watch', '--interval', '10'], cli);
      const audit = auditeur({
        database: postgresAdapter(db.driver, db.options),
        events: EVENTS,
        keys: { kek: generateKek() },
      });

      await audit.context.run(CONTEXT, () =>
        db.transaction((tx) => audit.log.RoleChanged(roleChange(tx))),
      );

      await expect
        .poll(async () => (await postgresAdapter(db.driver, db.options).health()).pending)
        .toBe(0);
      stop();

      expect(await watching).toBe(0);
      expect(cli.lines).toContain('Sealed 1 entry.');
    });

    it('keeps --watch running through failed passes, and exits 1 when stopped', async () => {
      const db = await scratch(database, { binding: 'pg', placement: 'schema', migrate: false });

      open.push(db);

      let stop!: () => void;
      const stopped = new Promise<void>((resolve) => {
        stop = resolve;
      });
      const cli = io(db, stopped);
      const watching = run(['seal', '--schema', db.schema, '--watch', '--interval', '10'], cli);

      await expect
        .poll(() => cli.lines.filter((line) => line.includes('sealing failed')).length)
        .toBeGreaterThan(1);
      stop();

      expect(await watching).toBe(1);
      expect(cli.lines[0]).toContain("Auditeur's tables are not ready");
    });

    it('stops --watch at once on a stop signal, whatever the interval', async () => {
      const db = await scratch(database, { binding: 'pg', placement: 'schema' });

      open.push(db);

      let stop!: () => void;
      const stopped = new Promise<void>((resolve) => {
        stop = resolve;
      });
      const watching = run(
        ['seal', '--schema', db.schema, '--watch', '--interval', '600000'],
        io(db, stopped),
      );

      await new Promise((resolve) => setTimeout(resolve, 200));

      const start = performance.now();

      stop();

      expect(await watching).toBe(0);
      expect(performance.now() - start).toBeLessThan(1000);
    });

    it('verifies a tenant with a JWKS file, and fails once a body is edited', async () => {
      const db = await scratch(database, { binding: 'pg', placement: 'schema' });

      open.push(db);

      const privateKey = await generateSigningKey();
      const audit = auditeur({
        database: postgresAdapter(db.driver, db.options),
        events: EVENTS,
        keys: { kek: generateKek() },
        signing: { current: { keyId: 'sig_1', privateKey } },
        checkpoints: { every: 1 },
      });

      await audit.context.run(CONTEXT, () =>
        db.transaction((tx) => audit.log.RoleChanged(roleChange(tx))),
      );
      await audit.seal();

      const keys = join(await mkdtemp(join(tmpdir(), 'auditeur-keys-')), 'jwks.json');

      await writeFile(keys, JSON.stringify(await audit.publicKeys()));

      const cli = io(db);
      const args = ['verify', '--schema', db.schema, '--tenant', CONTEXT.tenantId, '--keys', keys];

      // A second entry, sealed and signed by the command line with the key from the environment.
      await audit.context.run(CONTEXT, () =>
        db.transaction((tx) => audit.log.RoleChanged(roleChange(tx, 'editor'))),
      );

      const signing = { ...cli, env: { ...cli.env, AUDITEUR_SIGNING_KEY: privateKey } };

      expect(
        await run(
          ['seal', '--schema', db.schema, '--key-id', 'sig_1', '--checkpoint-every', '1'],
          signing,
        ),
      ).toBe(0);
      expect(cli.lines.slice(-2)).toEqual(['Sealed 1 entry.', 'Signed 1 checkpoint.']);
      cli.lines.length = 0;

      expect(await run(args, cli)).toBe(0);
      expect(cli.lines).toContain('Chain: ok');
      expect(cli.lines[0]).toMatch(/^Checked 2 seals and 2 checkpoints/);
      expect(cli.lines).toContainEqual(expect.stringContaining('checkpoint policy was not given'));
      cli.lines.length = 0;

      expect(await run([...args, '--checkpoint-every', '1'], cli)).toBe(0);
      expect(cli.lines).toContain('Chain: ok');
      expect(cli.lines.join('\n')).not.toContain('checkpoint policy was not given');

      await db.admin.query(
        `set session_replication_role = replica; update ${db.schema}.auditeur_events set body = 'x'`,
      );
      cli.lines.length = 0;

      expect(await run(args, cli)).toBe(1);
      expect(cli.lines).toContain('Chain: NOT ok');
    });

    it('holds, erases once released, signs the certificate, and purges', async () => {
      const db = await scratch(database, { binding: 'pg', placement: 'schema' });

      open.push(db);

      const kek = generateKek();
      const audit = auditeur({
        database: postgresAdapter(db.driver, db.options),
        events: EVENTS,
        // A named KEK: the CLI must use the same name to read the app's keys.
        keys: { kek, kekId: 'kek_app' },
        retention: { tiers: { standard: '1y', legal: '7y' }, default: 'standard' },
      });

      await audit.context.run(CONTEXT, () =>
        db.transaction((tx) => audit.log.RoleChanged(roleChange(tx))),
      );

      const cli = io(db);
      const signingKey = await generateSigningKey();
      const env = {
        ...cli.env,
        AUDITEUR_KEK: kek,
        AUDITEUR_KEK_ID: 'kek_app',
        AUDITEUR_SIGNING_KEY: signingKey,
        AUDITEUR_SIGNING_KEY_ID: 'sig_1',
      };

      const ops = { ...cli, env };
      const as = ['--schema', db.schema, '--tenant', CONTEXT.tenantId, '--by', 'ops:jo'];
      function lastJson() {
        return JSON.parse(cli.lines.slice(cli.lines.lastIndexOf('{')).join('\n'));
      }

      expect(await run(['hold', ...as, '--subject', 'usr_ada', '--reason', 'case 1'], ops)).toBe(0);

      const { holdId } = lastJson() as { holdId: string };

      expect(await run(['holds', ...as], ops)).toBe(0);
      expect(cli.lines).toContain(`    "holdId": "${holdId}",`);

      await expect(run(['erase', ...as, '--subject', 'usr_ada'], ops)).rejects.toThrow(
        /covers usr_ada/,
      );
      expect(await run(['release', ...as, '--hold', holdId], ops)).toBe(0);
      expect(await run(['holds', ...as], ops)).toBe(0);
      expect(cli.lines.at(-1)).toBe('[]');
      expect(await run(['erase', ...as, '--subject', 'usr_ada', '--ref', 'DSR-9'], ops)).toBe(0);

      const { eventId } = lastJson() as { eventId: string };

      expect(lastJson()).toMatchObject({ subjectId: 'usr_ada', requestRef: 'DSR-9' });
      expect(await run(['certificate', ...as, '--entry', eventId], ops)).toBe(1);
      expect(cli.lines.at(-1)).toBe(`No erasure certificate for entry ${eventId}.\n`);

      expect(await run(['seal', '--schema', db.schema], ops)).toBe(0);
      expect(cli.lines).toContain('Signed 1 erasure certificate.');
      expect(await run(['certificate', ...as, '--entry', eventId], ops)).toBe(0);
      expect(lastJson()).toMatchObject({ eventId, keyId: 'sig_1' });

      // An operator with only the public keys can check it too; with none, it warns.
      const reader = { ...cli, env: { ...cli.env, AUDITEUR_KEK: kek, AUDITEUR_KEK_ID: 'kek_app' } };
      const keys = join(await mkdtemp(join(tmpdir(), 'auditeur-keys-')), 'jwks.json');
      const { publicJwk } = await importSigningKey('sig_1', signingKey);
      const unchecked = /^Its signature was not checked/;

      await writeFile(keys, JSON.stringify({ keys: [publicJwk] }));
      expect(await run(['certificate', ...as, '--entry', eventId, '--keys', keys], reader)).toBe(0);
      expect(cli.lines.at(-1)).not.toMatch(unchecked);
      expect(await run(['certificate', ...as, '--entry', eventId], reader)).toBe(0);
      expect(cli.lines.at(-1)).toMatch(unchecked);

      const before = cli.lines.length;

      expect(await run(['export-bundle', ...as, '--keys', keys], reader)).toBe(0);
      expect(JSON.parse(cli.lines[before]!)).toMatchObject({
        type: 'auditeur.bundle',
        tenantId: CONTEXT.tenantId,
      });

      const empty = ['--schema', db.schema, '--tenant', 'tenant_empty', '--by', 'ops:jo'];

      expect(await run(['export-bundle', ...empty], ops)).toBe(1);
      expect(cli.lines.at(-1)).toBe('Nothing sealed in tenant_empty from sequence 1.\n');

      const retention = ['--retention', 'standard=1d'];

      expect(await run(['purge', ...as, ...retention, '--dry-run'], ops)).toBe(0);
      expect(cli.lines.at(-1)).toMatch(/^standard: 0 past retention/);
      expect(await run(['retention', ...as, ...retention], ops)).toBe(0);
      // 5: the role change, the hold, its release, the erasure and the bundle export.
      expect(cli.lines.at(-1)).toMatch(/^standard: keeps 1d, 5 entries, oldest /);

      // The app wrote its entry under its default tier, "standard": a purge that lists only
      // "legal" must say it left that entry, and fail, so a cron job is noticed.
      const legalOnly = ['--retention', 'legal=7y'];

      expect(await run(['purge', ...as, ...legalOnly, '--dry-run'], ops)).toBe(1);
      expect(cli.lines.at(-1)).toMatch(/^Not purged: 1 entry in tier "standard" \(oldest /);
      expect(await run(['retention', ...as, ...legalOnly], ops)).toBe(1);
      expect(cli.lines.at(-1)).toMatch(/^Not purged: 1 entry in tier "standard"/);
    });

    it('rewraps every key with the new KEK, and needs the previous KEK id', async () => {
      const db = await scratch(database, { binding: 'pg', placement: 'schema' });

      open.push(db);

      const old = generateKek();
      const next = generateKek();
      const audit = auditeur({
        database: postgresAdapter(db.driver, db.options),
        events: EVENTS,
        keys: { kek: old },
      });

      await audit.context.run(CONTEXT, () =>
        db.transaction((tx) => audit.log.RoleChanged(roleChange(tx))),
      );

      const cli = io(db);
      const env = {
        ...cli.env,
        AUDITEUR_KEK: next,
        AUDITEUR_KEK_ID: 'kek_2',
        AUDITEUR_PREVIOUS_KEK: old,
      };

      const as = ['--schema', db.schema, '--by', 'ops:jo'];

      await expect(run(['rewrap-keys', ...as], { ...cli, env })).rejects.toThrow(
        /AUDITEUR_PREVIOUS_KEK_ID/,
      );

      const ops = { ...cli, env: { ...env, AUDITEUR_PREVIOUS_KEK_ID: 'kek_1' } };

      expect(await run(['rewrap-keys', ...as, '--batch', '1'], ops)).toBe(0);
      expect(cli.lines.at(-1)).toMatch(/^Rewrapped [1-9]\d* keys? in 1 tenant with kek_2\.$/);

      const { rows } = await db.admin.query(
        `select distinct kek_id from ${db.schema}.auditeur_keys where wrapped is not null`,
      );

      expect(rows).toEqual([{ kek_id: 'kek_2' }]);
    });

    it('says what each database of split storage is, and gives advice for the command', async () => {
      const app = await scratch(database, { binding: 'pg', placement: 'schema', storage: 'app' });
      const log = await scratch(database, { binding: 'pg', placement: 'schema', storage: 'log' });

      open.push(app, log);

      const onApp = io(app);
      const onLog = io(log);

      expect(await run(['health', '--schema', app.schema], onApp)).toBe(0);
      expect(onApp.lines).toEqual([
        'Database: the app database of split storage (the outbox and the keys)',
        'Outbox entries: 0',
        'Oldest in the outbox: none',
        'Tables: ok',
      ]);

      expect(await run(['health', '--schema', log.schema], onLog)).toBe(0);
      expect(onLog.lines).toEqual([
        'Database: the log database of split storage',
        'Unsealed entries: 0',
        'Oldest unsealed: none',
        'Tables: ok',
      ]);

      for (const argv of [['seal'], ['seal', '--watch'], ['verify', '--tenant', 'tenant_acme']]) {
        await expect(run([...argv, '--schema', app.schema], onApp)).rejects.toThrow(
          /--url is the app database of split storage.*Pass the log database as --url/,
        );
      }

      const ops = ['--tenant', 'tenant_acme', '--by', 'ops:jo', '--schema'];

      await expect(
        run(['hold', ...ops, log.schema, '--reason', 'case 1'], {
          ...onLog,
          env: { ...onLog.env, AUDITEUR_KEK: generateKek() },
        }),
      ).rejects.toThrow(/--url is the log database of split storage.*--log-url/);
    });
  });
});
