import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { AuditConfigError } from 'auditeur';
import { Command, CommanderError, InvalidArgumentError, Option } from 'commander';
import { postgresAdapter } from '~/adapter/postgres-adapter.ts';
import { migrate } from '~/migrate.ts';
import { namesFor } from '~/sql/names.ts';
import { MIGRATIONS, rolesSql } from '~/sql/schema.ts';
import type { PostgresAdapter } from '~/adapter/postgres-adapter.ts';
import { connect } from './connect.ts';
import type { Connection } from './connect.ts';

/** Where the CLI writes, and how it connects. Tests replace them all. */
export interface Io {
  out(text: string): void;
  err(text: string): void;
  connect(url: string): Promise<Connection>;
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
  from?: number;
  out: string;
}

interface MigrateOptions extends DatabaseOptions {
  partition?: 'monthly';
}

interface SealOptions extends DatabaseOptions {
  watch?: boolean;
  interval: number;
  limit: number;
  tenant?: string;
}

interface OutFile {
  name: string;
  sql: string;
}

/** Runs the CLI on `argv` (the arguments after `auditeur`). Returns the process exit code. */
export async function run(argv: string[], io: Io): Promise<number> {
  const exit: Exit = { code: 0 };

  try {
    await program(io, exit).parseAsync(argv, { from: 'user' });
  } catch (error) {
    // Commander has already written its message (or the help) to `io`.
    if (error instanceof CommanderError) return error.exitCode;

    throw error;
  }

  return exit.code;
}

/** The exit code a command sets, when it is not 0. */
interface Exit {
  code: number;
}

function program(io: Io, exit: Exit): Command {
  const cli = new Command('auditeur')
    .description("Auditeur's Postgres tables, sealer and health checks.")
    .exitOverride()
    .configureOutput({ writeOut: io.out, writeErr: io.err })
    .showHelpAfterError('(run auditeur --help for usage)');

  cli
    .command('generate')
    .description("Write Auditeur's SQL migrations to files, for your migrator")
    .addOption(schemaOption())
    .addOption(
      new Option(
        '--orm <orm>',
        'only what the ORM cannot make: triggers and the schema version',
      ).choices(['drizzle']),
    )
    .option('--roles', 'also write least-rights roles (auditeur_writer, auditeur_sealer)')
    .option('--inline', "with --roles: let the app's role seal inline")
    .addOption(partitionOption())
    .option('--from <version>', 'only the migrations after this schema version', wholeNumber)
    .option('--out <path>', 'a folder, or a .sql file when one file is written', '.')
    .action((options: GenerateOptions) => generate(options, io));

  databaseCommand(cli, 'migrate', "Apply Auditeur's migrations to the database")
    .addOption(partitionOption())
    .action((options: MigrateOptions) =>
      withConnection(options, io, (db) => migrateCommand(options, db, io)),
    );

  databaseCommand(cli, 'seal', "Seal unsealed entries into each tenant's hash chain")
    .option('--watch', 'keep sealing until stopped')
    .option('--interval <ms>', 'with --watch: the wait when nothing is left', wholeNumber, 1000)
    .option('--limit <n>', 'the most entries per tenant per run', wholeNumber, 1000)
    .option('--tenant <id>', 'seal this tenant only')
    .action(async (options: SealOptions) => {
      exit.code = await withConnection(options, io, (db) => seal(options, db, io));
    });

  databaseCommand(
    cli,
    'health',
    'Report the unsealed backlog and any problem with the tables',
  ).action(async (options: DatabaseOptions) => {
    exit.code = await withConnection(options, io, (db) => health(options, db, io));
  });

  return cli;
}

function databaseCommand(cli: Command, name: string, description: string): Command {
  return cli
    .command(name)
    .description(description)
    .option('--url <url>', 'database URL (default: DATABASE_URL)')
    .addOption(schemaOption());
}

function schemaOption(): Option {
  return new Option(
    '--schema <name>',
    'the Postgres schema of the tables (default: the search_path)',
  );
}

function partitionOption(): Option {
  return new Option(
    '--partition <interval>',
    'partition auditeur_events by month (plain SQL only)',
  ).choices(['monthly']);
}

function wholeNumber(value: string): number {
  const number = Number(value);

  if (!Number.isSafeInteger(number) || number < 1) {
    throw new InvalidArgumentError('Not a whole number of 1 or more.');
  }

  return number;
}

async function withConnection<T>(
  options: DatabaseOptions,
  io: Io,
  fn: (db: Connection) => Promise<T>,
): Promise<T> {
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

function adapterOptions(options: DatabaseOptions): { schema?: string } {
  return options.schema === undefined ? {} : { schema: options.schema };
}

async function generate(options: GenerateOptions, io: Io): Promise<void> {
  const drizzle = options.orm === 'drizzle';
  const partition = options.partition ?? null;

  if (drizzle && partition !== null) {
    throw new AuditConfigError(
      'drizzle-kit cannot make partitioned tables: drop --orm or --partition',
    );
  }

  if (options.inline === true && options.roles !== true) {
    throw new AuditConfigError('--inline needs --roles');
  }

  const names = namesFor(options.schema ?? null);
  const from = options.from ?? 0;
  const files: OutFile[] = MIGRATIONS.filter((migration) => migration.version > from).map(
    (migration) => {
      const id = `auditeur-${String(migration.version).padStart(4, '0')}-${migration.name}`;
      const extras = migration.extras(names, { partition });

      return drizzle
        ? { name: `${id}-triggers.sql`, sql: extras }
        : { name: `${id}.sql`, sql: `${migration.tables(names, { partition })}\n${extras}` };
    },
  );

  if (options.roles === true) {
    files.push({
      name: 'auditeur-roles.sql',
      sql: rolesSql(names, { inline: options.inline === true }),
    });
  }

  if (files.length === 0) {
    io.out(`Nothing to write: schema version ${from} is the latest.\n`);

    return;
  }

  for (const path of await writeFiles(files, options.out)) io.out(`Wrote ${path}\n`);

  if (drizzle) {
    io.out(`
Next, with drizzle-kit:
  1. Export the tables from your schema:  export * from '@auditeur/postgres/drizzle/schema';
  2. npx drizzle-kit generate
  3. npx drizzle-kit generate --custom --name=auditeur-triggers
     and put the SQL written above in the migration.sql it creates
     (or run this again with --out set to that migration.sql)
  4. npx drizzle-kit migrate
`);
  }
}

async function writeFiles(files: OutFile[], out: string): Promise<string[]> {
  if (out.endsWith('.sql')) {
    if (files.length > 1) {
      throw new AuditConfigError(
        `--out ${out} is one file, but ${files.length} files are to be written: pass a folder`,
      );
    }

    await mkdir(dirname(out), { recursive: true });
    await writeFile(out, files[0]!.sql);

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

async function migrateCommand(options: MigrateOptions, db: Connection, io: Io): Promise<void> {
  const result = await migrate(db.driver, {
    ...adapterOptions(options),
    partition: options.partition ?? null,
  });

  io.out(
    result.from === result.to
      ? `Already at schema version ${result.to}.\n`
      : `Migrated from schema version ${result.from} to ${result.to}.\n`,
  );
}

interface SealPass {
  sealed: number;
  failed: number;
  more: boolean;
}

/** Seals every pending tenant once. A tenant that fails is reported, and the rest go on. */
async function sealPass(adapter: PostgresAdapter<unknown>, options: SealOptions, io: Io) {
  const tenants =
    options.tenant === undefined
      ? await adapter.pendingTenants({ limit: options.limit })
      : [options.tenant];
  const pass: SealPass = { sealed: 0, failed: 0, more: tenants.length === options.limit };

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

  return pass;
}

/** A pass that cannot stop the watcher: a lost connection is reported, and the next pass retries. */
async function watchedPass(
  adapter: PostgresAdapter<unknown>,
  options: SealOptions,
  io: Io,
): Promise<SealPass> {
  try {
    return await sealPass(adapter, options, io);
  } catch (error) {
    io.err(`auditeur: sealing failed: ${(error as Error).message}\n`);

    return { sealed: 0, failed: 1, more: false };
  }
}

async function seal(options: SealOptions, db: Connection, io: Io): Promise<number> {
  const adapter = postgresAdapter(db.driver, adapterOptions(options));
  const watch = options.watch === true;
  const stopped = watch ? io.stopSignal() : new Promise<void>(() => undefined);
  let stop = false;
  let failed = 0;

  void stopped.then(() => {
    stop = true;
  });

  do {
    const pass = watch
      ? await watchedPass(adapter, options, io)
      : await sealPass(adapter, options, io);

    failed += pass.failed;

    if (pass.sealed > 0 || !watch) {
      io.out(`Sealed ${pass.sealed} ${pass.sealed === 1 ? 'entry' : 'entries'}.\n`);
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

async function health(options: DatabaseOptions, db: Connection, io: Io): Promise<number> {
  const report = await postgresAdapter(db.driver, adapterOptions(options)).health();
  const oldest = report.oldestPendingMs === null ? 'none' : `${report.oldestPendingMs} ms`;

  io.out(`Unsealed entries: ${report.pending}\n`);
  io.out(`Oldest unsealed: ${oldest}\n`);

  for (const problem of report.problems) io.out(`Problem: ${problem}\n`);

  if (report.problems.length === 0) io.out('Tables: ok\n');

  return report.problems.length === 0 ? 0 : 1;
}

/** The real process: stdout, stderr, the environment, and Ctrl+C or SIGTERM to stop. */
export function processIo(): Io {
  return {
    out: (text) => process.stdout.write(text),
    err: (text) => process.stderr.write(text),
    connect,
    env: process.env,
    stopSignal: () =>
      new Promise((resolve) => {
        process.once('SIGINT', () => resolve());
        process.once('SIGTERM', () => resolve());
      }),
  };
}
