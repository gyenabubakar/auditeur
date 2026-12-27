// oxlint-disable-next-line import/no-nodejs-modules -- the command line runs on Node
import { mkdir, readFile, writeFile } from 'node:fs/promises';
// oxlint-disable-next-line import/no-nodejs-modules -- the command line runs on Node
import { dirname, join } from 'node:path';
import { AuditConfigError } from '~/errors.ts';
import { checkpointTenant, DEFAULT_CHECKPOINTS } from '~/integrity/checkpointer.ts';
import { certifyErasures } from '~/integrity/records.ts';
import { importSigningKey, importVerifyingKey } from '~/integrity/signing.ts';
import { verifyChain } from '~/integrity/verify.ts';
import { WrongStorageSideError } from '~/sql/sql-adapter.ts';
import type { CommandOptions, DatabaseCli } from '~/cli/run.ts';
import type { Anchor } from '~/integrity/anchor.ts';
import type { CheckpointPolicy, Signer } from '~/integrity/checkpointer.ts';
import type { Jwks, VerifyingKey } from '~/integrity/signing.ts';
import type { SqlDriver } from '~/sql/executor.ts';
import type { MigrateResult, Migration } from '~/sql/migrations.ts';
import type { SqlAdapter } from '~/sql/sql-adapter.ts';
import type { StorageSide } from '~/sql/tables.ts';
import { runLifecycle } from './lifecycle-commands.ts';
import type { LifecycleOptions } from './lifecycle-commands.ts';

export interface Connection {
  driver: SqlDriver<unknown>;
  close(): Promise<void>;
}

/** What a database's package brings to the commands. */
export interface DatabaseKit {
  adapter(driver: SqlDriver<unknown>, options: { schema?: string }): SqlAdapter<unknown>;
  migrate(driver: SqlDriver<unknown>, options: MigrateOptions): Promise<MigrateResult>;
  /** The files `generate` writes, and what to tell the user to do with them. */
  generate(options: GenerateOptions): { files: OutFile[]; next: string };
}

/** Where the commands write, and how they connect. Tests replace them all. */
export interface Io {
  out(text: string): void;
  err(text: string): void;
  connect(url: string): Promise<Connection>;
  readFile(path: string): Promise<string>;
  env: Record<string, string | undefined>;
  /** Resolves when the user asks `seal --watch` to stop. Only `seal --watch` listens. */
  stopSignal(): Promise<void>;
}

interface DatabaseOptions {
  url?: string;
  schema?: string;
}

interface GenerateOptions {
  schema?: string;
  orm?: 'drizzle';
  roles?: boolean;
  inline?: boolean;
  partition?: 'monthly';
  storage?: StorageSide;
  from?: number;
  out: string;
}

interface VerifyCommandOptions extends DatabaseOptions {
  tenant: string;
  from?: number;
  to?: number;
  keys?: string;
  /** From `--anchor`: the core CLI makes the anchors. */
  anchor?: Anchor[];
  checkpointEvery?: number;
  checkpointMaxAge?: number;
  json?: boolean;
}

interface MigrateOptions extends DatabaseOptions {
  partition?: 'monthly';
  storage?: StorageSide;
}

interface SealOptions extends DatabaseOptions {
  watch?: boolean;
  interval: number;
  limit: number;
  tenant?: string;
  keyId?: string;
  checkpointEvery?: number;
  checkpointMaxAge?: number;
}

interface OutFile {
  name: string;
  sql: string;
}

/**
 * The database commands of the `auditeur` CLI. The `auditeur` package defines the commands and
 * parses their options, then runs these with them. Each returns the exit code.
 */
export function sqlCommands(kit: DatabaseKit, io: Io): DatabaseCli {
  function adapterOf(options: DatabaseOptions, db: Connection): SqlAdapter<unknown> {
    return kit.adapter(db.driver, options.schema === undefined ? {} : { schema: options.schema });
  }

  return {
    generate: (options) => generate(kit, options as unknown as GenerateOptions, io),
    migrate: (options) =>
      withConnection(options, io, async (db) =>
        reportMigration(await kit.migrate(db.driver, options), io),
      ),
    seal: (options) =>
      withConnection(options, io, (db) =>
        needingLogDatabase(() =>
          seal(options as unknown as SealOptions, adapterOf(options, db), io),
        ),
      ),
    health: (options) => withConnection(options, io, (db) => health(adapterOf(options, db), io)),
    verify: (options) =>
      withConnection(options, io, (db) =>
        needingLogDatabase(() =>
          verify(options as unknown as VerifyCommandOptions, adapterOf(options, db), io),
        ),
      ),
    lifecycle: (name, options) =>
      withConnection(options, io, async (db) => {
        const logUrl = (options.logUrl as string | undefined) ?? io.env.AUDITEUR_LOG_DATABASE_URL;
        const database = adapterOf(options, db);

        if (logUrl === undefined || logUrl === '') {
          return withSplitAdvice(() =>
            runLifecycle(name, options as LifecycleOptions, { database, log: null, io }),
          );
        }

        const log = await io.connect(logUrl);

        try {
          return await withSplitAdvice(() =>
            runLifecycle(name, options as LifecycleOptions, {
              database,
              log: adapterOf(options, log),
              io,
            }),
          );
        } finally {
          await log.close();
        }
      }),
  };
}

const SPLIT_ADVICE: Record<StorageSide, string> = {
  log: '--url is the log database of split storage, which holds no keys. Pass the app database as --url and this one as --log-url (or set AUDITEUR_LOG_DATABASE_URL).',
  app: '--url is the app database of split storage. Pass the log database as --log-url (or set AUDITEUR_LOG_DATABASE_URL).',
};

async function withSplitAdvice(run: () => Promise<number>): Promise<number> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof WrongStorageSideError) {
      throw new AuditConfigError(SPLIT_ADVICE[error.side]);
    }

    throw error;
  }
}

/** Sealing and checking read the log, so with split storage `--url` must be the log database. */
async function needingLogDatabase(run: () => Promise<number>): Promise<number> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof WrongStorageSideError) {
      throw new AuditConfigError(
        '--url is the app database of split storage, which holds no log. Pass the log database as --url.',
      );
    }

    throw error;
  }
}

async function withConnection(
  options: CommandOptions & DatabaseOptions,
  io: Io,
  fn: (db: Connection) => Promise<number>,
): Promise<number> {
  const url = options.url ?? io.env.DATABASE_URL;

  if (url === undefined || url === '') {
    throw new AuditConfigError('Pass --url, or set DATABASE_URL');
  }

  const db = await io.connect(url);

  try {
    return await fn(db);
  } finally {
    await db.close();
  }
}

async function generate(kit: DatabaseKit, options: GenerateOptions, io: Io): Promise<number> {
  const { files, next } = kit.generate(options);

  if (files.length === 0) {
    io.out(`Nothing to write: schema version ${options.from ?? 0} is the latest.\n`);

    return 0;
  }

  for (const path of await writeFiles(files, options.out)) io.out(`Wrote ${path}\n`);

  if (next !== '') io.out(next);

  return 0;
}

/** A migration's file, without its extension. With split storage each database gets its own. */
export function migrationId(
  migration: Pick<Migration, 'name' | 'version'>,
  storage: StorageSide | null,
): string {
  const version = String(migration.version).padStart(4, '0');

  return `auditeur-${version}-${migration.name}${storage === null ? '' : `-${storage}`}`;
}

/**
 * Writes each file into the `out` folder. An `out` ending in `.sql` gets every migration in
 * one file, in order: one custom migration for a migrator. The roles always need a folder.
 */
async function writeFiles(files: OutFile[], out: string): Promise<string[]> {
  if (out.endsWith('.sql')) {
    if (files.some((file) => file.name.startsWith('auditeur-roles'))) {
      throw new AuditConfigError(`--out ${out} is one file: pass a folder to write the roles too`);
    }

    await mkdir(dirname(out), { recursive: true });
    await writeFile(out, files.map((file) => file.sql.trim()).join('\n--> statement-breakpoint\n'));

    return [out];
  }

  await mkdir(out, { recursive: true });

  return Promise.all(
    files.map(async (file) => {
      const path = join(out, file.name);

      await writeFile(path, file.sql);

      return path;
    }),
  );
}

function reportMigration(result: MigrateResult, io: Io): number {
  if (result.from === result.to) {
    io.out(`Already at schema version ${result.to}.\n`);
  } else {
    io.out(`Migrated from schema version ${result.from} to ${result.to}.\n`);
  }

  return 0;
}

interface SealPass {
  sealed: number;
  signed: number;
  certified: number;
  failed: number;
  more: boolean;
}

/** What every seal pass needs. */
interface Sealing {
  adapter: SqlAdapter<unknown>;
  options: SealOptions;
  io: Io;
  /** From AUDITEUR_SIGNING_KEY: without it, no checkpoint is signed. */
  signer: Signer | null;
}

/** Seals every pending tenant once. A tenant that fails is reported, and the rest go on. */
async function sealPass(s: Sealing): Promise<SealPass> {
  const { adapter, options, io } = s;
  let tenants: string[];

  if (options.tenant === undefined) {
    tenants = await adapter.pendingTenants({ limit: options.limit });
  } else {
    tenants = [options.tenant];
  }

  const pass: SealPass = {
    sealed: 0,
    signed: 0,
    certified: 0,
    failed: 0,
    more: options.tenant === undefined && tenants.length === options.limit,
  };

  for (const tenantId of tenants) {
    try {
      const result = await adapter.seal(tenantId, { limit: options.limit });

      pass.sealed += result.sealed;
      pass.more ||= result.sealed === options.limit;
    } catch (error) {
      pass.failed += 1;
      io.err(`auditeur: sealing ${tenantId} failed: ${(error as Error).message}\n`);
    }
  }

  if (s.signer !== null) await signPass(s, s.signer, pass);

  return pass;
}

/** Signs a checkpoint for each tenant that is due one. */
async function signPass(s: Sealing, signer: Signer, pass: SealPass): Promise<void> {
  let due: string[];

  if (s.options.tenant === undefined) {
    due = await s.adapter.checkpointsDue({ ...signer.policy, limit: s.options.limit });
  } else {
    due = [s.options.tenant];
  }

  for (const tenantId of due) {
    try {
      if ((await checkpointTenant(s.adapter, tenantId, signer)) !== null) pass.signed += 1;
    } catch (error) {
      pass.failed += 1;
      s.io.err(`auditeur: signing ${tenantId} failed: ${(error as Error).message}\n`);
    }
  }

  try {
    pass.certified += await certifyErasures(s.adapter, signer.key, s.options.limit);
  } catch (error) {
    pass.failed += 1;
    s.io.err(`auditeur: signing erasure certificates failed: ${(error as Error).message}\n`);
  }
}

/** A pass that cannot stop the watcher: a lost connection is reported, and the next pass retries. */
async function watchedPass(s: Sealing): Promise<SealPass> {
  try {
    return await sealPass(s);
  } catch (error) {
    if (error instanceof WrongStorageSideError) throw error;

    s.io.err(`auditeur: sealing failed: ${(error as Error).message}\n`);

    return { sealed: 0, signed: 0, certified: 0, failed: 1, more: false };
  }
}

/** The signing key from the environment: a secret, so never a command-line option. */
async function signerOf(options: SealOptions, io: Io): Promise<Signer | null> {
  const privateKey = io.env.AUDITEUR_SIGNING_KEY;

  if (privateKey === undefined || privateKey === '') return null;

  const keyId = options.keyId ?? io.env.AUDITEUR_SIGNING_KEY_ID;

  if (keyId === undefined || keyId === '') {
    throw new AuditConfigError(
      'AUDITEUR_SIGNING_KEY is set: pass --key-id, or set AUDITEUR_SIGNING_KEY_ID',
    );
  }

  return {
    key: await importSigningKey(keyId, privateKey),
    policy: {
      ...DEFAULT_CHECKPOINTS,
      ...(options.checkpointEvery === undefined ? {} : { every: options.checkpointEvery }),
      ...(options.checkpointMaxAge === undefined ? {} : { maxAgeMs: options.checkpointMaxAge }),
    },
  };
}

async function seal(options: SealOptions, adapter: SqlAdapter<unknown>, io: Io): Promise<number> {
  const sealing: Sealing = { adapter, options, io, signer: await signerOf(options, io) };

  const watch = options.watch === true;
  const stopped = watch ? io.stopSignal() : new Promise<void>(() => undefined);
  let stop = false;
  let failed = 0;

  void stopped.then(() => {
    stop = true;
  });

  do {
    const pass = watch ? await watchedPass(sealing) : await sealPass(sealing);

    failed += pass.failed;

    if (pass.sealed > 0 || !watch) {
      io.out(`Sealed ${pass.sealed} ${pass.sealed === 1 ? 'entry' : 'entries'}.\n`);
    }

    if (pass.signed > 0) {
      io.out(`Signed ${pass.signed} ${pass.signed === 1 ? 'checkpoint' : 'checkpoints'}.\n`);
    }

    if (pass.certified > 0) {
      io.out(
        `Signed ${pass.certified} erasure ${pass.certified === 1 ? 'certificate' : 'certificates'}.\n`,
      );
    }

    if (watch && !pass.more && !stop) {
      let timer: ReturnType<typeof setTimeout> | undefined;

      await Promise.race([
        stopped,
        new Promise((resolve) => {
          timer = setTimeout(resolve, options.interval);
        }),
      ]);
      // A pending timer would keep the process alive after a stop signal.
      clearTimeout(timer);
    }
  } while (watch && !stop);

  return failed === 0 ? 0 : 1;
}

async function health(adapter: SqlAdapter<unknown>, io: Io): Promise<number> {
  const { storage } = await adapter.checkSchema();
  const report = await adapter.health();

  function wait(ms: number | null): string {
    return ms === null ? 'none' : `${ms} ms`;
  }

  if (storage === 'app') {
    io.out('Database: the app database of split storage (the outbox and the keys)\n');

    if (report.problems.length === 0) {
      const outbox = await adapter.intakeHealth!();

      io.out(`Outbox entries: ${outbox.pending}\n`);
      io.out(`Oldest in the outbox: ${wait(outbox.oldestPendingMs)}\n`);
    }
  } else {
    if (storage === 'log') io.out('Database: the log database of split storage\n');

    io.out(`Unsealed entries: ${report.pending}\n`);
    io.out(`Oldest unsealed: ${wait(report.oldestPendingMs)}\n`);
  }

  for (const problem of report.problems) io.out(`Problem: ${problem}\n`);

  if (report.problems.length === 0) io.out('Tables: ok\n');

  return report.problems.length === 0 ? 0 : 1;
}

/** The sealer's policy, when the user gave any part of it: without it, lateness is not judged. */
function verifierPolicy(options: VerifyCommandOptions): CheckpointPolicy | null {
  if (options.checkpointEvery === undefined && options.checkpointMaxAge === undefined) return null;

  return {
    every: options.checkpointEvery ?? DEFAULT_CHECKPOINTS.every,
    maxAgeMs: options.checkpointMaxAge ?? DEFAULT_CHECKPOINTS.maxAgeMs,
  };
}

async function verify(
  options: VerifyCommandOptions,
  adapter: SqlAdapter<unknown>,
  io: Io,
): Promise<number> {
  const keys = new Map<string, VerifyingKey>();

  if (options.keys !== undefined) {
    const jwks = JSON.parse(await io.readFile(options.keys)) as Jwks;

    for (const jwk of jwks.keys ?? []) keys.set(jwk.kid, await importVerifyingKey(jwk.kid, jwk));
  }

  const report = await verifyChain(
    adapter,
    {
      tenantId: options.tenant,
      ...(options.from === undefined ? {} : { from: options.from }),
      ...(options.to === undefined ? {} : { to: options.to }),
      anchors: options.anchor !== undefined,
    },
    { keys, anchors: options.anchor ?? [], policy: verifierPolicy(options) },
  );

  if (options.json === true) {
    io.out(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    io.out(
      `Checked ${report.checked} ${report.checked === 1 ? 'seal' : 'seals'} and ${report.checkpoints} ${report.checkpoints === 1 ? 'checkpoint' : 'checkpoints'} of ${report.tenantId}, sequences ${report.from} to ${report.to}.\n`,
    );

    if (report.purged > 0) {
      io.out(
        `Of those, ${report.purged} ${report.purged === 1 ? 'entry was' : 'entries were'} purged, as signed purge records list.\n`,
      );
    }

    for (const problem of report.problems) io.out(`Problem: ${JSON.stringify(problem)}\n`);
    for (const note of report.notes) io.out(`Note: ${note}\n`);

    io.out(report.ok ? 'Chain: ok\n' : 'Chain: NOT ok\n');
  }

  return report.ok ? 0 : 1;
}

/** The real process: stdout, stderr, the environment, and Ctrl+C or SIGTERM to stop. */
export function processIo(connect: Io['connect']): Io {
  return {
    out: (text) => process.stdout.write(text),
    err: (text) => process.stderr.write(text),
    connect,
    readFile: (path) => readFile(path, 'utf8'),
    env: process.env,
    stopSignal: () =>
      new Promise((resolve) => {
        process.once('SIGINT', () => resolve());
        process.once('SIGTERM', () => resolve());
      }),
  };
}
