import { describe, expect, it } from 'vitest';
import { row } from '~/adapter-tests/rows.ts';
import { createInstance } from '~/auditeur.ts';
import { definePack } from '~/compliance/check.ts';
import { defineEvent } from '~/events/index.ts';
import { exportBundle } from '~/integrity/bundle.ts';
import { checkpointTenant, DEFAULT_CHECKPOINTS } from '~/integrity/checkpointer.ts';
import { generateSigningKey, importSigningKey } from '~/integrity/signing.ts';
import { memoryAdapter } from '~/memory/adapter.ts';
import { TEST_KEK } from '~/testing/index.ts';
import { runCli } from './run.ts';
import type { CliIo, CommandOptions, DatabaseCli } from './run.ts';

function io(
  files: Record<string, string> = {},
  database: CliIo['database'] = async () => null,
  modules: Record<string, unknown> = {},
) {
  let out = '';
  let err = '';
  const written = new Map<string, string>();
  const cli: CliIo & { stdout(): string; stderr(): string; written: Map<string, string> } = {
    written,
    loadModule: async (path) => modules[path],
    async writeFile(path, content) {
      let text = '';

      for await (const chunk of content) text += chunk;

      written.set(path, text);
    },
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

    const keyless = io(files);

    expect(await runCli(['verify', '--bundle', 'b.ndjson'], keyless)).toBe(1);
    expect(keyless.stdout()).toContain('No public keys were given');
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

describe('coverage and evidence', () => {
  const Pinged = defineEvent('probe.pinged', { standalone: true });
  const pack = definePack({
    id: 'probe',
    name: 'Probe',
    version: '1.0.0',
    source: { title: 'Ours', note: 'Ours.' },
    controls: [
      {
        id: 'P.1',
        title: 'Pings',
        asks: 'Pings are logged.',
        events: ['probe.pinged'],
        evidence: [{ question: 'Every ping', filter: 'action:probe.pinged' }],
        limits: ['Only pings.'],
      },
    ],
  });

  function app() {
    return createInstance(
      { database: memoryAdapter(), events: [Pinged], keys: { kek: TEST_KEK }, packs: [pack] },
      true,
    );
  }

  it('fails --ci while a pack event is never written, and passes once it is', async () => {
    const audit = app();
    const before = io({}, undefined, { './audit.js': { audit } });

    expect(await runCli(['coverage', '--config', './audit.js', '--ci'], before)).toBe(1);
    expect(before.stdout()).toContain('probe.pinged is defined but has no entries in 90 days');

    await audit.context.run({ tenantId: 't', actor: { type: 'system', name: 'x' } }, () =>
      Pinged.log({}),
    );

    const after = io({}, undefined, { './audit.js': { default: audit } });

    expect(await runCli(['coverage', '--config', './audit.js', '--ci'], after)).toBe(0);
    expect(after.stdout()).toContain('No errors.');
  });

  it('writes an evidence folder, and refuses a module with no instance', async () => {
    const audit = app();

    await audit.context.run({ tenantId: 't', actor: { type: 'system', name: 'x' } }, () =>
      Pinged.log({}),
    );

    const cli = io({}, undefined, { './audit.js': { audit } });
    const args = ['--tenant', 't', '--pack', 'probe', '--control', 'P.1', '--period', '2000..2999'];

    expect(
      await runCli(
        ['evidence', '--config', './audit.js', ...args, '--by', 'sam', '--out', 'ev'],
        cli,
      ),
    ).toBe(0);
    expect([...cli.written.keys()]).toEqual(['ev/README.md', 'ev/01-every-ping.csv']);
    expect(cli.written.get('ev/README.md')).toContain('Every ping: **1** entries');

    const empty = io({}, undefined, { './audit.js': {} });

    await expect(runCli(['coverage', '--config', './audit.js'], empty)).rejects.toThrow(
      /must export your auditeur instance/,
    );
  });
});
