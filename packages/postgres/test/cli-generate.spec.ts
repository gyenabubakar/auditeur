import { mkdtemp, readdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Io } from '~/cli/commands.ts';
import { run } from './support/cli.ts';

interface TestIo extends Io {
  stdout(): string;
  stderr(): string;
}

function io(env: Record<string, string> = {}): TestIo {
  let out = '';
  let err = '';

  return {
    out: (text) => {
      out += text;
    },
    err: (text) => {
      err += text;
    },
    stdout: () => out,
    stderr: () => err,
    connect: () => Promise.reject(new Error('no database in this test')),
    readFile: (path) => readFile(path, 'utf8'),
    env,
    stopSignal: () => new Promise(() => undefined),
  };
}

async function folder(): Promise<string> {
  return mkdtemp(join(tmpdir(), 'auditeur-cli-'));
}

describe('auditeur generate', () => {
  it('writes the plain SQL migration, and the roles when asked', async () => {
    const out = await folder();

    expect(await run(['generate', '--out', out, '--roles', '--schema', 'audit'], io())).toBe(0);
    expect((await readdir(out)).sort()).toEqual([
      'auditeur-0001-init.sql',
      'auditeur-0002-checkpoints.sql',
      'auditeur-roles.sql',
    ]);

    const sql = await readFile(join(out, 'auditeur-0001-init.sql'), 'utf8');

    expect(sql).toContain('create table audit.auditeur_events');
    expect(sql).toContain('create trigger auditeur_insert_only');
  });

  it('writes only the triggers and the schema version for Drizzle, with the next steps', async () => {
    const out = await folder();
    const cli = io();

    await run(['generate', '--orm', 'drizzle', '--out', out], cli);

    const sql = await readFile(join(out, 'auditeur-0001-init-triggers.sql'), 'utf8');

    expect(sql).not.toContain('create table');
    expect(sql).toContain('create trigger auditeur_insert_only');
    expect(cli.stdout()).toContain('drizzle-kit generate --custom --name=auditeur-triggers');
  });

  it('writes every migration, in order, into one file when --out ends in .sql', async () => {
    const out = join(await folder(), 'migrations', 'audit.sql');

    await run(['generate', '--out', out, '--partition', 'monthly'], io());

    const sql = await readFile(out, 'utf8');

    expect(sql).toContain('partition by range (recorded_at)');
    expect(sql.indexOf('create table auditeur_events')).toBeLessThan(
      sql.indexOf('create table auditeur_checkpoints'),
    );
    await expect(run(['generate', '--out', out, '--roles'], io())).rejects.toThrow(/pass a folder/);
  });

  it('writes only the newer migrations for an upgrade, and nothing from the latest', async () => {
    const out = await folder();
    const cli = io();

    await run(['generate', '--from', '1', '--out', out], cli);

    expect(await readdir(out)).toEqual(['auditeur-0002-checkpoints.sql']);

    const latest = await folder();

    await run(['generate', '--from', '2', '--out', latest], cli);

    expect(await readdir(latest)).toEqual([]);
    expect(cli.stdout()).toContain('Nothing to write: schema version 2 is the latest.\n');
  });

  it.each([
    [['generate', '--orm', 'drizzle', '--partition', 'monthly'], /cannot make partitioned/],
    [['generate', '--inline'], /--inline needs --roles/],
    [['generate', '--roles', '--out', 'x.sql'], /pass a folder/],
    [['generate', '--schema', 'Audit'], /lowercase/],
    [['health'], /DATABASE_URL/],
  ])('refuses %j', async (argv, message) => {
    await expect(run(argv, io())).rejects.toThrow(message);
  });

  it.each([
    [['generate', '--orm', 'prisma'], /Allowed choices are drizzle/],
    [['generate', '--partition', 'weekly'], /Allowed choices are monthly/],
    [['generate', '--from', 'abc'], /Not a whole number/],
    [['seal', '--limit', '0'], /Not a whole number/],
    [['health', '--watch'], /unknown option '--watch'/],
    [['vacuum'], /unknown command 'vacuum'/],
  ])('reports bad input %j with exit code 1, before connecting', async (argv, message) => {
    const cli = io();

    expect(await run(argv, cli)).toBe(1);
    expect(cli.stderr()).toMatch(message);
  });

  it('prints the usage of the CLI and of each command', async () => {
    const cli = io();

    expect(await run(['--help'], cli)).toBe(0);
    expect(cli.stdout()).toContain('Usage: auditeur [options] [command]');
    expect(cli.stdout()).toContain('generate [options]');

    const seal = io();

    expect(await run(['seal', '--help'], seal)).toBe(0);
    expect(seal.stdout()).toContain('--watch');
  });
});
