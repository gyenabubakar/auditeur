import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { rewrittenHistory } from '~/_test/rewritten-history.ts';
import { row } from '~/adapter-tests/rows.ts';
import { createInstance } from '~/auditeur.ts';
import { definePack } from '~/compliance/check.ts';
import { importKek } from '~/crypto.ts';
import { defineEvent } from '~/events/index.ts';
import { fileAnchor } from '~/integrity/anchors/file.ts';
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
    env: {},
    stopSignal: async () => {},
    stdout: () => out,
    stderr: () => err,
  };

  return cli;
}

describe('the auditeur command', () => {
  it('makes a KEK that importKek accepts, alone on stdout so a script can take it', async () => {
    const cli = io();

    expect(await runCli(['keys', 'kek'], cli)).toBe(0);

    const kek = cli.stdout().trim();

    expect(kek).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(await importKek(kek)).toBeDefined();
    expect(cli.stderr()).toContain('AUDITEUR_KEK');
  });

  it('makes a key pair that signing.current accepts', async () => {
    const cli = io();

    expect(await runCli(['keys', 'generate'], cli)).toBe(0);

    const privateKey = cli.stdout().split('\n')[3]!;

    expect(cli.stdout()).toContain('Key id: sig_2026_12');
    expect((await importSigningKey('sig_2026_12', privateKey)).keyId).toBe('sig_2026_12');
  });

  // Workers cannot read the type test from disk.
  it.skipIf(globalThis.navigator?.userAgent === 'Cloudflare-Workers')(
    'prints the config that type-tests/keys-generate.ts compiles',
    async () => {
      const cli = io();
      const typeTest = await readFile(
        fileURLToPath(new URL('../../type-tests/keys-generate.ts', import.meta.url)),
        'utf8',
      );
      const snippet = /\/\/ keys generate: start\n([\s\S]*?) {2}\/\/ keys generate: end/.exec(
        typeTest,
      )![1]!;

      await runCli(['keys', 'generate'], cli);

      expect(cli.stdout()).toContain(`In your config:\n${snippet}`);
    },
  );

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
    expect(cli.stdout()).toContain('Checked 2 entries and 1 checkpoint of t,');

    const wrong = io({ ...files, 'b.ndjson': bundle.replace(/"hash":"[0-9a-f]/, '"hash":"x') });

    expect(await runCli(['verify', '--bundle', 'b.ndjson', '--keys', 'keys.json'], wrong)).toBe(1);
    expect(wrong.stdout()).toContain('Bundle: NOT ok');

    const keyless = io(files);

    expect(await runCli(['verify', '--bundle', 'b.ndjson'], keyless)).toBe(1);
    expect(keyless.stdout()).toContain('No public keys were given');
  });

  it('compares a bundle with an anchor given by --anchor', async () => {
    const env = (globalThis as { process?: { env: Record<string, string | undefined> } }).process
      ?.env;
    const path = `${env?.TMPDIR ?? '/tmp'}/auditeur-anchor-${crypto.randomUUID()}.ndjson`;
    const { honest, rewritten, publicKeys } = await rewrittenHistory([fileAnchor({ path })]);
    const files = {
      'honest.ndjson': honest,
      'rewritten.ndjson': rewritten,
      'keys.json': JSON.stringify(publicKeys),
    };

    function args(bundle: string): string[] {
      return ['verify', '--bundle', bundle, '--keys', 'keys.json', '--anchor', `file:${path}`];
    }

    const ok = io(files);

    expect(await runCli(args('honest.ndjson'), ok)).toBe(0);
    expect(ok.stdout()).toContain('Bundle: ok');

    const caught = io(files);

    expect(await runCli(args('rewritten.ndjson'), caught)).toBe(1);
    expect(caught.stdout()).toContain(
      `Problem: {"kind":"anchor_disagrees","anchor":"file:${path}","sequence":2}`,
    );
    expect(caught.stdout()).toContain('Bundle: NOT ok');
  });

  it('reads the credentials of an --anchor from the environment', async () => {
    const bundle = ['verify', '--bundle', 'b.ndjson', '--anchor'];
    const keyed = io();

    keyed.env = { AWS_ACCESS_KEY_ID: 'AKID', AWS_SECRET_ACCESS_KEY: 'secret' };

    await expect(runCli([...bundle, 's3://audit/'], io())).rejects.toThrow(
      '--anchor s3://audit/ needs AWS_ACCESS_KEY_ID in the environment',
    );
    await expect(runCli([...bundle, 'r2://audit/'], keyed)).rejects.toThrow(
      /needs CLOUDFLARE_ACCOUNT_ID/,
    );
    await expect(runCli([...bundle, 'ftp://audit/'], keyed)).rejects.toThrow(/use s3:\/\//);
  });

  it('parses the database commands, and runs them through the database package', async () => {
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

    const jwk = { kty: 'OKP', crv: 'Ed25519', x: 'x', kid: 'sig_1', alg: 'EdDSA', use: 'sig' };
    const cli = io({ 'keys.json': JSON.stringify({ keys: [jwk] }) }, async () => database);

    expect(await runCli(['verify', '--tenant', 't', '--from', '2'], cli)).toBe(0);
    expect(await runCli(['seal', '--watch', '--key-id', 'sig_1'], cli)).toBe(0);
    expect(
      await runCli(
        ['purge', '--tenant', 't', '--by', 'ops:jo', '--retention', 'standard=1y', '--dry-run'],
        cli,
      ),
    ).toBe(0);
    expect(await runCli(['erase', '--tenant', 't', '--by', 'ops:jo'], cli)).toBe(1);

    const as = ['--tenant', 't', '--by', 'ops:jo'];

    expect(await runCli(['holds', ...as, '--all'], cli)).toBe(0);
    expect(
      await runCli(['certificate', ...as, '--entry', 'evt_1', '--keys', 'keys.json'], cli),
    ).toBe(0);
    expect(await runCli(['export-bundle', ...as, '--from', '3', '--to', '9'], cli)).toBe(0);
    expect(await runCli(['export-bundle', ...as, '--entry', 'evt_1', '--to', '9'], cli)).toBe(1);
    expect(cli.stderr()).toContain("option '--entry <id>' cannot be used with option '--to");

    expect(seen).toEqual([
      ['verify', { tenant: 't', from: 2 }],
      ['seal', { watch: true, keyId: 'sig_1', interval: 1000, limit: 1000 }],
      ['purge', { tenant: 't', by: 'ops:jo', retention: 'standard=1y', dryRun: true }],
      ['holds', { tenant: 't', by: 'ops:jo', all: true }],
      ['certificate', { tenant: 't', by: 'ops:jo', entry: 'evt_1', publicKeys: { sig_1: jwk } }],
      ['export-bundle', { tenant: 't', by: 'ops:jo', from: 3, to: 9 }],
    ]);

    expect(cli.stderr()).toContain("required option '--subject <id>' not specified");
  });

  it('says when no database package is installed', async () => {
    const without = io();

    expect(await runCli(['migrate'], without)).toBe(1);
    expect(without.stderr()).toContain('"migrate" needs a database package: @auditeur/postgres,');
    expect(await runCli(['migrate', '--url', 'mysql://h/db'], without)).toBe(1);
    expect(without.stderr()).toContain('"migrate" needs @auditeur/mysql.');
  });

  it.each([
    [['migrate', '--url', 'mysql://h/db'], {}, ['mysql']],
    [['migrate', '--url', 'postgresql://h/db'], {}, ['postgres']],
    [['holds', '--tenant', 't', '--by', 'jo'], { DATABASE_URL: 'mysql://h/db' }, ['mysql']],
    [['generate'], { DATABASE_URL: 'postgres://h/db' }, ['postgres']],
    [['generate', '--database', 'mysql'], { DATABASE_URL: 'postgres://h/db' }, ['mysql']],
    [['migrate', '--url', 'file:./app.db'], {}, ['sqlite']],
    [['migrate', '--url', 'libsql://h'], {}, ['sqlite']],
    [['migrate', '--url', 'https://h'], {}, ['sqlite']],
    [['migrate', '--url', 'wss://h'], {}, ['sqlite']],
    [['generate'], {}, ['postgres', 'mysql', 'sqlite']],
  ])('looks for the package of the database: %j %j', async (argv, env, expected) => {
    const asked: string[] = [];
    const cli = io({}, async (name) => {
      asked.push(name);

      return null;
    });

    await runCli(argv, { ...cli, env });

    expect(asked).toEqual(expected);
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

describe('deliver and forward', () => {
  const Pinged = defineEvent('probe.pinged', { standalone: true });

  async function splitApp() {
    const log = memoryAdapter();
    const audit = createInstance(
      {
        database: memoryAdapter(),
        events: { Pinged },
        keys: { kek: TEST_KEK },
        storage: { log },
        retention: { tiers: { standard: '1y' }, default: 'standard' },
      },
      true,
    );

    await audit.context.run({ tenantId: 't', actor: { type: 'system', name: 'x' } }, () =>
      audit.log.Pinged({}),
    );

    return { audit, log };
  }

  it('runs one pass on the instance from --config', async () => {
    const { audit, log } = await splitApp();
    const cli = io({}, undefined, { './audit.js': { audit } });

    expect(await runCli(['forward', '--config', './audit.js'], cli)).toBe(0);
    expect(cli.stdout()).toBe('Forwarded 1 entry.\n');
    expect(log.entries()).toHaveLength(1);

    expect(await runCli(['deliver', '--config', './audit.js'], cli)).toBe(0);
    expect(cli.stdout()).toContain('Sent 0 streams, 0 failed, 0 alerts.\n');
  });

  it('keeps running with --watch until the stop signal', async () => {
    const { audit, log } = await splitApp();
    const cli = io({}, undefined, { './audit.js': { audit } });
    let release: (() => void) | undefined;
    const stopped = new Promise<void>((resolve) => {
      release = resolve;
    });

    cli.stopSignal = () => stopped;

    const running = runCli(
      ['forward', '--config', './audit.js', '--watch', '--interval', '5'],
      cli,
    );

    let settled = false;

    void running.then(() => {
      settled = true;
    });
    await expect.poll(() => log.entries().length).toBe(1);
    expect(settled).toBe(false);
    release?.();
    expect(await running).toBe(0);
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
      { database: memoryAdapter(), events: { Pinged }, keys: { kek: TEST_KEK }, packs: [pack] },
      true,
    );
  }

  it('fails --ci while a pack event is never written, and passes once it is', async () => {
    const audit = app();
    const before = io({}, undefined, { './audit.js': { audit } });

    expect(await runCli(['coverage', '--config', './audit.js', '--ci'], before)).toBe(1);
    expect(before.stdout()).toContain('probe.pinged is defined but has no entries in 90 days');

    await audit.context.run({ tenantId: 't', actor: { type: 'system', name: 'x' } }, () =>
      audit.log.Pinged({}),
    );

    const after = io({}, undefined, { './audit.js': { default: audit } });

    expect(await runCli(['coverage', '--config', './audit.js', '--ci'], after)).toBe(0);
    expect(after.stdout()).toContain('No errors.');
  });

  it('writes an evidence folder, and refuses a module with no instance', async () => {
    const audit = app();

    await audit.context.run({ tenantId: 't', actor: { type: 'system', name: 'x' } }, () =>
      audit.log.Pinged({}),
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
    expect(cli.written.get('ev/README.md')).toContain('Every ping: **1** entry\n');
    expect(cli.stdout()).toContain('Wrote 2 files to ev:');

    const empty = io({}, undefined, { './audit.js': {} });

    await expect(runCli(['coverage', '--config', './audit.js'], empty)).rejects.toThrow(
      /must export your auditeur instance/,
    );
  });
});
