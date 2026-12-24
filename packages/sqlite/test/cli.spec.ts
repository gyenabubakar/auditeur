import { mkdtemp, readdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { auditeur, generateKek, generateSigningKey } from 'auditeur';
import { describe, expect, it } from 'vitest';
import type { Io } from 'auditeur/sql/cli';
import { sqliteAdapter } from '~/adapter/sqlite-adapter.ts';
import { connect } from '~/cli/connect.ts';
import { run } from './support/cli.ts';
import { scratch } from './support/databases.ts';
import { CONTEXT, EVENTS, roleChange } from './support/events.ts';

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
    const db = await scratch({ migrate: false });
    const kek = generateKek();
    const cli = io(db.url);

    expect(await run(['health'], cli)).toBe(1);
    expect(await run(['migrate'], cli)).toBe(0);
    expect(await run(['migrate'], cli)).toBe(0);
    expect(cli.lines.slice(-2)).toEqual([
      'Migrated from schema version 0 to 1.',
      'Already at schema version 1.',
    ]);

    const audit = auditeur({
      database: sqliteAdapter(db.driver),
      events: EVENTS,
      keys: { kek },
    });

    await audit.context.run(CONTEXT, async () => {
      for (const role of ['a', 'b', 'c']) {
        await db.transaction((tx) => audit.log.RoleChanged(roleChange(tx, role)));
      }
    });

    cli.env = {
      ...cli.env,
      AUDITEUR_KEK: kek,
      AUDITEUR_SIGNING_KEY: await generateSigningKey(),
      AUDITEUR_SIGNING_KEY_ID: 'sig_1',
    };

    const as = ['--tenant', CONTEXT.tenantId];

    expect(await run(['seal', '--checkpoint-every', '1'], cli)).toBe(0);
    expect(cli.lines.slice(-2)).toEqual(['Sealed 3 entries.', 'Signed 1 checkpoint.']);
    expect(await run(['health'], cli)).toBe(0);
    expect(cli.lines.at(-1)).toBe('Tables: ok');
    expect(await run(['erase', ...as, '--by', 'ops:jo', '--subject', 'usr_ada'], cli)).toBe(0);

    expect(await run(['seal'], cli)).toBe(0);
    expect(await run(['verify', ...as], cli)).toBe(0);
    expect(cli.lines).toContain('Chain: ok');
    await db.close();
  });
});
