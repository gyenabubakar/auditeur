import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { auditeur, generateKek, generateSigningKey } from 'auditeur';
import { afterEach, describe, expect, it } from 'vitest';
import { postgresAdapter } from '~/adapter/postgres-adapter.ts';
import type { Io } from '~/cli/commands.ts';
import { run } from './support/cli.ts';
import { DATABASES, scratch } from './support/databases.ts';
import { CONTEXT, EVENTS, roleChange, RoleChanged } from './support/events.ts';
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
          await db.transaction((tx) => audit.log(RoleChanged, roleChange(tx, role)));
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
        db.transaction((tx) => audit.log(RoleChanged, roleChange(tx))),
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
        db.transaction((tx) => audit.log(RoleChanged, roleChange(tx))),
      );
      await audit.seal();

      const keys = join(await mkdtemp(join(tmpdir(), 'auditeur-keys-')), 'jwks.json');

      await writeFile(keys, JSON.stringify(await audit.publicKeys()));

      const cli = io(db);
      const args = ['verify', '--schema', db.schema, '--tenant', CONTEXT.tenantId, '--keys', keys];

      // A second entry, sealed and signed by the command line with the key from the environment.
      await audit.context.run(CONTEXT, () =>
        db.transaction((tx) => audit.log(RoleChanged, roleChange(tx, 'editor'))),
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

      await db.admin.query(
        `set session_replication_role = replica; update ${db.schema}.auditeur_events set body = 'x'`,
      );
      cli.lines.length = 0;

      expect(await run(args, cli)).toBe(1);
      expect(cli.lines).toContain('Chain: NOT ok');
    });
  });
});
