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
    expect((await readdir(out)).sort()).toEqual(['auditeur-0001-init.sql', 'auditeur-roles.sql']);

    const sql = await readFile(join(out, 'auditeur-0001-init.sql'), 'utf8');

    expect(sql).toContain('create table audit.auditeur_events');
    expect(sql).toContain('create trigger auditeur_insert_only');
  });

  it('writes each database of split storage its own tables and roles', async () => {
    const app = await folder();
    const log = await folder();

    await run(['generate', '--out', app, '--roles', '--storage', 'app'], io());
    await run(['generate', '--out', log, '--roles', '--storage', 'log'], io());

    expect((await readdir(app)).sort()).toEqual([
      'auditeur-0001-init-app.sql',
      'auditeur-roles-app.sql',
    ]);

    const appSql = await readFile(join(app, 'auditeur-0001-init-app.sql'), 'utf8');
    const logSql = await readFile(join(log, 'auditeur-0001-init-log.sql'), 'utf8');
    const appRoles = await readFile(join(app, 'auditeur-roles-app.sql'), 'utf8');
    const logRoles = await readFile(join(log, 'auditeur-roles-log.sql'), 'utf8');

    expect(appSql).toContain('create table auditeur_keys');
    expect(appSql).toContain("('storage', 'app')");
    expect(appSql).not.toMatch(/create table auditeur_events|create trigger|create function/);

    expect(logSql).toContain('create table auditeur_events');
    expect(logSql).toContain("('storage', 'log')");
    expect(logSql).not.toMatch(/auditeur_keys|auditeur_intake|auditeur_coalesce/);

    expect(appRoles).toContain('grant delete on auditeur_keys to auditeur_purger');
    expect(appRoles).not.toContain('auditeur_events');
    expect(logRoles).not.toMatch(/auditeur_keys|auditeur_intake|auditeur_coalesce/);
    await expect(
      run(['generate', '--out', app, '--storage', 'app', '--partition', 'monthly'], io()),
    ).rejects.toThrow(/drop --partition for the app database/);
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

  it('writes nothing for an upgrade from the latest version', async () => {
    const out = await folder();
    const cli = io();

    await run(['generate', '--from', '1', '--out', out], cli);

    expect(await readdir(out)).toEqual([]);
    expect(cli.stdout()).toBe('Nothing to write: schema version 1 is the latest.\n');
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
