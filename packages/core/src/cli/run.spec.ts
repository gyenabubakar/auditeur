import { describe, expect, it } from 'vitest';
import { row } from '~/adapter-tests/rows.ts';
import { exportBundle } from '~/integrity/bundle.ts';
import { checkpointTenant, DEFAULT_CHECKPOINTS } from '~/integrity/checkpointer.ts';
import { generateSigningKey, importSigningKey } from '~/integrity/signing.ts';
import { memoryAdapter } from '~/memory/adapter.ts';
import { runCli } from './run.ts';
import type { CliIo, CommandOptions, DatabaseCli } from './run.ts';

function io(files: Record<string, string> = {}, database: CliIo['database'] = async () => null) {
  let out = '';
  let err = '';
  const cli: CliIo & { stdout(): string; stderr(): string } = {
    out: (text) => {
      out += text;
    },
    err: (text) => {
      err += text;
    },
    readFile: async (path) => files[path]!,
    async *readStream(path) {
      yield files[path]!;
    },
    database,
    now: () => new Date('2026-12-08T00:00:00Z'),
    stdout: () => out,
    stderr: () => err,
  };

  return cli;
}

describe('the auditeur command', () => {
  it('makes a key pair that signing.current accepts', async () => {
    const cli = io();

    expect(await runCli(['keys', 'generate'], cli)).toBe(0);

    const privateKey = cli.stdout().split('\n')[3]!;

    expect(cli.stdout()).toContain('Key id: sig_2026_12');
    expect((await importSigningKey('sig_2026_12', privateKey)).keyId).toBe('sig_2026_12');
  });

  it('verifies a bundle file against a JWKS file', async () => {
    const db = memoryAdapter();
    const key = await importSigningKey('sig_1', await generateSigningKey());

    for (let index = 0; index < 2; index++) {
      const entry = await row({ tenantId: 't' });

      await db.transaction((tx) => db.insert(tx, [entry]));
    }

    await db.seal('t', { limit: 10 });
    await checkpointTenant(db, 't', { key, policy: { ...DEFAULT_CHECKPOINTS, every: 1 } });

    let bundle = '';

    for await (const line of exportBundle(db, new Map(), { tenantId: 't' })) bundle += line;

    const files = { 'b.ndjson': bundle, 'keys.json': JSON.stringify({ keys: [key.publicJwk] }) };
    const cli = io(files);

    expect(await runCli(['verify', '--bundle', 'b.ndjson', '--keys', 'keys.json'], cli)).toBe(0);
    expect(cli.stdout()).toContain('Bundle: ok');

    const wrong = io({ ...files, 'b.ndjson': bundle.replace(/"hash":"[0-9a-f]/, '"hash":"x') });

    expect(await runCli(['verify', '--bundle', 'b.ndjson', '--keys', 'keys.json'], wrong)).toBe(1);
    expect(wrong.stdout()).toContain('Bundle: NOT ok');
  });

  it('parses the database commands, and runs them through @auditeur/postgres', async () => {
    const seen: [string, CommandOptions][] = [];

    function record(name: string) {
      return async (options: CommandOptions) => {
        seen.push([name, options]);

        return 0;
      };
    }

    const database: DatabaseCli = {
      generate: record('generate'),
      migrate: record('migrate'),
      seal: record('seal'),
      health: record('health'),
      verify: record('verify'),
      lifecycle: (name, options) => record(name)(options),
    };

    const cli = io({}, async () => database);

    expect(await runCli(['verify', '--tenant', 't', '--from', '2'], cli)).toBe(0);
    expect(await runCli(['seal', '--watch', '--key-id', 'sig_1'], cli)).toBe(0);
    expect(
      await runCli(
        ['purge', '--tenant', 't', '--by', 'ops:jo', '--retention', 'standard=1y', '--dry-run'],
        cli,
      ),
    ).toBe(0);
    expect(await runCli(['erase', '--tenant', 't', '--by', 'ops:jo'], cli)).toBe(1);
    expect(seen).toEqual([
      ['verify', { tenant: 't', from: 2 }],
      ['seal', { watch: true, keyId: 'sig_1', interval: 1000, limit: 1000 }],
      ['purge', { tenant: 't', by: 'ops:jo', retention: 'standard=1y', dryRun: true }],
    ]);

    expect(cli.stderr()).toContain("required option '--subject <id>' not specified");
  });

  it('says when @auditeur/postgres is missing', async () => {
    const without = io();

    expect(await runCli(['migrate'], without)).toBe(1);
    expect(without.stderr()).toContain('"migrate" needs @auditeur/postgres');
  });

  it('prints usage, and refuses unknown options and bad numbers', async () => {
    const cli = io();

    expect(await runCli(['--help'], cli)).toBe(0);
    expect(cli.stdout()).toContain('keys');
    expect(cli.stdout()).toContain('verify');

    const wrong = io();

    expect(await runCli(['keys', 'generate', '--nope'], wrong)).toBe(1);
    expect(wrong.stderr()).toContain("unknown option '--nope'");
    expect(await runCli(['seal', '--limit', '0'], wrong)).toBe(1);
    expect(wrong.stderr()).toContain('Not a whole number');
  });
});
