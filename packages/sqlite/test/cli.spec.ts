import { mkdtemp, readdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { auditeur, generateKek, generateSigningKey } from 'auditeur';
import { afterEach, describe, expect, it } from 'vitest';
import type { Io } from 'auditeur/sql/cli';
import { sqliteAdapter } from '~/adapter/sqlite-adapter.ts';
import { connect } from '~/cli/connect.ts';
import { run } from './support/cli.ts';
import { scratch } from './support/databases.ts';
import { CONTEXT, EVENTS, roleChange } from './support/events.ts';
import type { Scratch } from './support/databases.ts';

const open: Scratch[] = [];

afterEach(async () => {
  await Promise.all(open.splice(0).map((db) => db.close()));
});

async function empty(): Promise<Scratch> {
  const db = await scratch({ migrate: false });

  open.push(db);

  return db;
}

function io(url: string): Io & { lines: string[] } {
  const lines: string[] = [];

  return {
    lines,
    out: (text) => lines.push(...text.split('\n').filter((line) => line !== '')),
    err: (text) => lines.push(text),
    connect,
    readFile: (path) => readFile(path, 'utf8'),
    env: { DATABASE_URL: url },
    stopSignal: () => new Promise(() => undefined),
  };
}

describe('the CLI on SQLite', () => {
  it('writes the migration to a file, and refuses the options of Postgres', async () => {
    const out = await mkdtemp(join(tmpdir(), 'auditeur-sqlite-'));

    expect(await run(['generate', '--out', out], io(''))).toBe(0);
    expect(await readdir(out)).toEqual(['auditeur-0001-init.sql']);
    await expect(run(['generate', '--roles'], io(''))).rejects.toThrow(
      '--roles is for Postgres, not SQLite',
    );
  });

  it('migrates, reports health, seals, verifies and erases', async () => {
    const db = await empty();
    const kek = generateKek();
    const cli = io(db.url);

    expect(await run(['health'], cli)).toBe(1);
    expect(await run(['migrate'], cli)).toBe(0);
    expect(await run(['migrate'], cli)).toBe(0);
    expect(cli.lines.slice(-2)).toEqual([
      'Migrated from schema version 0 to 1.',
      'Already at schema version 1.',
    ]);

    const privateKey = await generateSigningKey();
    const audit = auditeur({
      database: sqliteAdapter(db.driver),
      events: EVENTS,
      keys: { kek },
      signing: { current: { keyId: 'sig_1', privateKey } },
    });

    await audit.context.run(CONTEXT, async () => {
      for (const role of ['a', 'b', 'c']) {
        await db.transaction((tx) => audit.log.RoleChanged(roleChange(tx, role)));
      }
    });

    cli.env = {
      ...cli.env,
      AUDITEUR_KEK: kek,
      AUDITEUR_SIGNING_KEY: privateKey,
      AUDITEUR_SIGNING_KEY_ID: 'sig_1',
    };
    cli.readFile = async () => JSON.stringify(await audit.publicKeys());

    const as = ['--tenant', CONTEXT.tenantId];

    expect(await run(['seal', '--checkpoint-every', '1'], cli)).toBe(0);
    expect(cli.lines.slice(-2)).toEqual(['Sealed 3 entries.', 'Signed 1 checkpoint.']);
    expect(await run(['health'], cli)).toBe(0);
    expect(cli.lines.at(-1)).toBe('Tables: ok');
    expect(await run(['erase', ...as, '--by', 'ops:jo', '--subject', 'usr_ada'], cli)).toBe(0);

    expect(await run(['seal'], cli)).toBe(0);
    expect(await run(['verify', ...as, '--keys', 'jwks.json'], cli)).toBe(0);
    expect(cli.lines).toContain('Chain: ok');

    const stranger = auditeur({
      database: sqliteAdapter(db.driver),
      events: EVENTS,
      keys: { kek },
      signing: { current: { keyId: 'sig_1', privateKey: await generateSigningKey() } },
    });

    cli.readFile = async () => JSON.stringify(await stranger.publicKeys());
    expect(await run(['verify', ...as, '--keys', 'jwks.json'], cli)).toBe(1);
  });

  it('waits between passes of --watch for one tenant, whatever the limit', async () => {
    const db = await empty();
    const cli = io(db.url);
    let passes = 0;

    expect(await run(['migrate'], cli)).toBe(0);
    cli.connect = async (url) => {
      const connection = await connect(url);
      const { driver } = connection;

      return {
        ...connection,
        driver: {
          ...driver,
          async transaction(fn) {
            passes += 1;
            // SQLite answers without waiting, so nothing else would run between two passes.
            await new Promise((resolve) => setTimeout(resolve, 1));

            return driver.transaction(fn);
          },
        },
      };
    };
    cli.stopSignal = () => new Promise((resolve) => setTimeout(resolve, 300));

    const watch = ['seal', '--watch', '--interval', '60000', '--tenant', 't', '--limit', '1'];

    expect(await run(watch, cli)).toBe(0);
    expect(passes).toBe(1);
  });
});
