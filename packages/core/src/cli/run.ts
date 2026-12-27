import { Command, CommanderError, InvalidArgumentError, Option } from 'commander';
import { generateKek } from '~/crypto.ts';
import { AuditConfigError } from '~/errors.ts';
import { generateSigningKey, importSigningKey } from '~/integrity/signing.ts';
import { verifyBundle } from '~/integrity/verify-bundle.ts';
import { counted } from '~/plural.ts';
import type { Anchor } from '~/integrity/anchor.ts';
import type { Jwks } from '~/integrity/signing.ts';
import { anchorFrom } from './anchor-option.ts';
import { complianceCommands } from './compliance-commands.ts';
import { workerCommands } from './worker-commands.ts';
import type { Env } from './anchor-option.ts';

/** Parsed options, as commander gives them to a command. */
export type CommandOptions = Record<string, unknown>;

/** The databases with a package, `@auditeur/<name>`, in the order they are looked for. */
const DATABASES = ['postgres', 'mysql', 'sqlite'] as const;

export type DatabaseName = (typeof DATABASES)[number];

/**
 * The database commands, from the `/cli` entry of the database's package. Each takes its parsed
 * options and returns the exit code.
 */
export interface DatabaseCli {
  generate(options: CommandOptions): Promise<number>;
  migrate(options: CommandOptions): Promise<number>;
  seal(options: CommandOptions): Promise<number>;
  health(options: CommandOptions): Promise<number>;
  verify(options: CommandOptions): Promise<number>;
  /** Holds, erasure, redaction, purge and subject exports, on a connected instance. */
  lifecycle(name: LifecycleCommand, options: CommandOptions): Promise<number>;
}

export type LifecycleCommand =
  | 'hold'
  | 'release'
  | 'holds'
  | 'certificate'
  | 'export-bundle'
  | 'erase'
  | 'redact'
  | 'purge'
  | 'retention'
  | 'export-subject'
  | 'rewrap-keys';

/** Where the CLI reads and writes. Tests replace it. */
export interface CliIo {
  out(text: string): void;
  err(text: string): void;
  readFile(path: string): Promise<string>;
  readStream(path: string): AsyncIterable<string>;
  /** The commands of `@auditeur/<name>`, or `null` when it is not installed. */
  database(name: DatabaseName): Promise<DatabaseCli | null>;
  /** Today, for the default key id. */
  now(): Date;
  /** Imports the module at this path, relative to where the command runs. */
  loadModule(path: string): Promise<unknown>;
  /** Writes a file, making its folder if needed. */
  writeFile(path: string, content: AsyncIterable<string>): Promise<void>;
  /** The environment: `verify --anchor` reads the anchor's credentials from it. */
  env: Env;
  /** Resolves when the user asks `deliver --watch` or `forward --watch` to stop. */
  stopSignal(): Promise<void>;
}

/** The exit code a command sets, when it is not 0. */
interface Exit {
  code: number;
}

/** Runs the CLI on `argv` (the arguments after `auditeur`). Returns the exit code. */
export async function runCli(argv: string[], io: CliIo): Promise<number> {
  const exit: Exit = { code: 0 };

  try {
    await program(io, exit).parseAsync(argv, { from: 'user' });
  } catch (error) {
    // Commander has already written its message, or the help.
    if (error instanceof CommanderError) return error.exitCode;

    throw error;
  }

  return exit.code;
}

function program(io: CliIo, exit: Exit): Command {
  const cli = new Command('auditeur')
    .description("Auditeur's command line: keys, verification, and the database tables.")
    .exitOverride()
    .configureOutput({ writeOut: io.out, writeErr: io.err })
    .showHelpAfterError('(run auditeur --help for usage)');

  const keys = cli.command('keys').description('Keys: the KEK, and signing keys for checkpoints');

  keys
    .command('kek')
    .description('Make a KEK, for AUDITEUR_KEK: 32 random bytes as base64url')
    .action(() => {
      io.out(`${generateKek()}\n`);
      io.err(
        'Put it in your secret store: as AUDITEUR_KEK for a new app, or as the next KEK in a rotation, not over the current one. Back it up apart from your database backups: without it, the personal data in the log cannot be read.\n',
      );
    });

  keys
    .command('generate')
    .description(
      'Make a signing key pair: the private key for the sealer and the purge job, the public one for all',
    )
    .option('--id <keyId>', 'the key id (default: sig_<year>_<month>)')
    .action(async (options: KeysGenerateOptions) => keysGenerate(options, io));

  databaseCommand(cli, {
    name: 'generate',
    description: "Write Auditeur's SQL migrations to files, for your migrator",
    connects: false,
  })
    .addOption(
      new Option(
        '--database <name>',
        'the database to write for (default: the one in DATABASE_URL, or whose package is installed)',
      ).choices(DATABASES),
    )
    .addOption(
      new Option(
        '--orm <orm>',
        'Postgres: only what the ORM cannot make: triggers and the schema version',
      ).choices(['drizzle']),
    )
    .option('--roles', 'Postgres: also write least-rights roles (writer, sealer, eraser, purger)')
    .option('--inline', "with --roles: let the app's role seal inline")
    .addOption(partitionOption())
    .addOption(storageOption())
    .option('--from <version>', 'only the migrations after this schema version', wholeNumber)
    .option('--out <path>', 'a folder, or a .sql file for every migration in one', '.')
    .action(runOn(io, exit, 'generate'));

  databaseCommand(cli, {
    name: 'migrate',
    description: "Apply Auditeur's migrations to the database",
  })
    .addOption(partitionOption())
    .addOption(storageOption())
    .action(runOn(io, exit, 'migrate'));

  databaseCommand(cli, {
    name: 'seal',
    description: "Seal unsealed entries into each tenant's hash chain, and sign checkpoints",
  })
    .option('--watch', 'keep sealing until stopped')
    .option('--interval <ms>', 'with --watch: the wait when nothing is left', wholeNumber, 1000)
    .option('--limit <n>', 'the most entries per tenant per run', wholeNumber, 1000)
    .option('--tenant <id>', 'seal this tenant only')
    .option(
      '--key-id <id>',
      'the id of the key in AUDITEUR_SIGNING_KEY (default: AUDITEUR_SIGNING_KEY_ID); with it, checkpoints are signed',
    )
    .option(
      '--checkpoint-every <n>',
      'sign once this many entries are unsigned (default 1000, or after 5 minutes)',
      wholeNumber,
    )
    .option(
      '--checkpoint-max-age <ms>',
      'sign once the oldest unsigned entry is this old (default 300000, or after 1000 entries)',
      wholeNumber,
    )
    .action(runOn(io, exit, 'seal'));

  databaseCommand(cli, {
    name: 'health',
    description: 'Report the unsealed backlog and any problem with the tables',
  }).action(runOn(io, exit, 'health'));

  databaseCommand(cli, {
    name: 'verify',
    description: "Check a tenant's chain in the database, or a bundle offline with --bundle",
  })
    .option('--tenant <id>', 'the tenant to check in the database')
    .option('--from <sequence>', 'the first sequence to check', wholeNumber)
    .option('--to <sequence>', 'the last sequence to check', wholeNumber)
    .option('--bundle <file>', 'check this bundle from exportBundle(), with no database')
    .option('--keys <file>', 'a JWKS file of the public keys you trust (from publicKeys())')
    .option(
      '--anchor <url>',
      'compare the checkpoints with this anchor: s3://bucket/prefix/, r2://bucket/prefix/, file:path or https://… (repeatable). S3 credentials come from AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY, plus AWS_SESSION_TOKEN for temporary credentials',
      (value: string, previous: string[] = []) => [...previous, value],
    )
    .option(
      '--checkpoint-every <n>',
      "the sealer's --checkpoint-every: with it or --checkpoint-max-age, late checkpoints are reported",
      wholeNumber,
    )
    .option(
      '--checkpoint-max-age <ms>',
      "the sealer's --checkpoint-max-age: with it or --checkpoint-every, late checkpoints are reported",
      wholeNumber,
    )
    .option('--json', 'print the whole report as JSON')
    .action(async (options: CommandOptions) => {
      if (options.anchor !== undefined) {
        options.anchor = (options.anchor as string[]).map((value) => anchorFrom(value, io.env));
      }

      if (options.bundle !== undefined) {
        exit.code = await verifyBundleCommand(options, io);
      } else if (options.tenant === undefined) {
        throw new AuditConfigError('Pass --tenant to check the database, or --bundle for a bundle');
      } else {
        await runOn(io, exit, 'verify')(options);
      }
    });

  lifecycleCommands(cli, io, exit);
  complianceCommands(cli, io, exit);
  workerCommands(cli, io, exit);

  return cli;
}

/**
 * Privacy and retention, for operators. Each needs AUDITEUR_KEK, as it writes an entry; purge
 * needs AUDITEUR_SIGNING_KEY and AUDITEUR_SIGNING_KEY_ID too.
 */
function lifecycleCommands(cli: Command, io: CliIo, exit: Exit): void {
  const commands: Array<[LifecycleCommand, string, (command: Command) => Command]> = [
    [
      'hold',
      'Place a legal hold: erase, redact and purge leave what it covers alone',
      (c) =>
        c
          .requiredOption('--reason <text>', 'why, such as the case number')
          .option('--subject <id>', 'hold what mentions this person')
          .option('--filter <filter>', 'hold what matches, such as "action:billing.*"'),
    ],
    ['release', 'Release a hold', (c) => c.requiredOption('--hold <id>', 'the hold id')],
    [
      'holds',
      'List the holds not released yet, with the id release needs',
      (c) => c.option('--all', 'also list released holds'),
    ],
    [
      'erase',
      "Make a person's personal data unreadable in every entry",
      (c) =>
        c
          .requiredOption('--subject <id>', 'the person')
          .option('--ref <text>', 'your reference for the request, such as a ticket id'),
    ],
    [
      'certificate',
      "Print an erasure's signed certificate, to prove it to the person who asked",
      (c) =>
        keysOption(
          c.requiredOption('--entry <id>', 'the data.erased entry, from what erase printed'),
          'to check its signature',
        ),
    ],
    [
      'redact',
      "Make one entry's sensitive values unreadable",
      (c) => c.requiredOption('--entry <id>', 'the entry').requiredOption('--reason <text>', 'why'),
    ],
    [
      'purge',
      'Delete entries past their retention, with a signed record',
      (c) => retentionOptions(c).option('--dry-run', 'count what would go, and delete nothing'),
    ],
    ['retention', 'Show each tier: how long it keeps entries, and its oldest', retentionOptions],
    [
      'export-subject',
      'Print everything about one person as JSON, for their access request',
      (c) => c.requiredOption('--subject <id>', 'the person'),
    ],
    [
      'export-bundle',
      "Print a tenant's bundle, for an auditor or verify --bundle",
      (c) =>
        keysOption(
          c
            .option('--from <sequence>', 'the first sequence (default: 1)', wholeNumber)
            .option(
              '--to <sequence>',
              'the last sequence (default: the newest sealed)',
              wholeNumber,
            )
            .addOption(
              new Option(
                '--entry <id>',
                'instead of --from and --to: the smallest bundle that proves this entry',
              ).conflicts(['from', 'to']),
            ),
          'to put in the bundle',
        ),
    ],
  ];

  function run(name: LifecycleCommand) {
    return async (options: CommandOptions): Promise<void> => {
      const database = await databaseFor(name, options, io);

      exit.code =
        database === null ? 1 : await database.lifecycle(name, await withPublicKeys(options, io));
    };
  }

  for (const [name, description, add] of commands) {
    add(
      logUrlOption(databaseCommand(cli, { name, description }))
        .requiredOption('--tenant <id>', 'the tenant')
        .requiredOption('--by <name>', 'who runs it, written into the entry it makes'),
    ).action(run(name));
  }

  // Every tenant's keys at once, so no --tenant.
  logUrlOption(
    databaseCommand(cli, {
      name: 'rewrap-keys',
      description:
        'After a KEK rotation, wrap every data key with AUDITEUR_KEK; AUDITEUR_PREVIOUS_KEK unwraps the old ones',
    }),
  )
    .requiredOption('--by <name>', 'who runs it, written into the entries it makes')
    .option('--batch <n>', 'keys per batch, 1 to 10000 (default: 500)')
    .action(run('rewrap-keys'));
}

function keysOption(command: Command, use: string): Command {
  return command.option(
    '--keys <file>',
    `a JWKS file of your public keys (from publicKeys()), ${use}: no private key needed`,
  );
}

/** Turns `--keys <file>` into `publicKeys`, the `signing.publicKeys` of the command's instance. */
async function withPublicKeys(options: CommandOptions, io: CliIo): Promise<CommandOptions> {
  if (typeof options.keys !== 'string') return options;

  const jwks = JSON.parse(await io.readFile(options.keys)) as Jwks;
  const { keys: _file, ...rest } = options;

  return { ...rest, publicKeys: Object.fromEntries(jwks.keys.map((jwk) => [jwk.kid, jwk])) };
}

/** The lifecycle commands decrypt or destroy keys: with split storage they need both databases. */
function logUrlOption(command: Command): Command {
  return command.option(
    '--log-url <url>',
    'split storage: the log database URL; --url is then the app database (default: AUDITEUR_LOG_DATABASE_URL)',
  );
}

function retentionOptions(command: Command): Command {
  return command
    .requiredOption(
      '--retention <tiers>',
      "how long each tier keeps entries, every tier of the app's retention: standard=1y,noisy=90d",
    )
    .option(
      '--default-tier <tier>',
      "the app's retention.default: the tier of entries written with no retention option",
    );
}

/** Runs one of the database package's commands. */
function runOn(io: CliIo, exit: Exit, name: Exclude<keyof DatabaseCli, 'lifecycle'>) {
  return async (options: CommandOptions): Promise<void> => {
    const database = await databaseFor(name, options, io);

    exit.code = database === null ? 1 : await database[name](options);
  };
}

const SCHEMES: Record<string, DatabaseName> = {
  'postgres:': 'postgres',
  'postgresql:': 'postgres',
  'mysql:': 'mysql',
  'file:': 'sqlite',
  'libsql:': 'sqlite',
  // `@libsql/client` takes these for a libSQL server too.
  'https:': 'sqlite',
  'http:': 'sqlite',
  'wss:': 'sqlite',
  'ws:': 'sqlite',
};

/**
 * The commands for the database that `--database` or the URL names, or else for the first
 * database whose package is installed. Says so when the package is missing.
 */
async function databaseFor(
  command: string,
  options: CommandOptions,
  io: CliIo,
): Promise<DatabaseCli | null> {
  const url = (options.url as string | undefined) ?? io.env.DATABASE_URL ?? '';
  const scheme = /^[a-z][a-z\d+.-]*:/i.exec(url)?.[0].toLowerCase() ?? '';
  const named = (options.database as DatabaseName | undefined) ?? SCHEMES[scheme];

  for (const name of named === undefined ? DATABASES : [named]) {
    const database = await io.database(name);

    if (database !== null) return database;
  }

  let missing = `a database package: ${DATABASES.map((name) => `@auditeur/${name}`).join(', ')}`;

  if (named !== undefined) missing = `@auditeur/${named}`;

  io.err(`auditeur: "${command}" needs ${missing}. Install it, or run auditeur --help.\n`);

  return null;
}

interface CommandSpec {
  name: string;
  description: string;
  /** `false` for commands that write files and never connect. */
  connects?: boolean;
}

function databaseCommand(cli: Command, spec: CommandSpec): Command {
  const command = cli.command(spec.name).description(spec.description);

  if (spec.connects !== false) {
    command.option('--url <url>', 'database URL (default: DATABASE_URL)');
  }

  return command.addOption(
    new Option('--schema <name>', 'the Postgres schema of the tables (default: the search_path)'),
  );
}

function storageOption(): Option {
  return new Option(
    '--storage <database>',
    'split storage: only the tables of the app database (outbox, keys, coalescing counters) or of the log database (the rest)',
  ).choices(['app', 'log']);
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

interface KeysGenerateOptions {
  id?: string;
}

async function keysGenerate(options: KeysGenerateOptions, io: CliIo): Promise<void> {
  const today = io.now();
  const keyId =
    options.id ??
    `sig_${today.getUTCFullYear()}_${String(today.getUTCMonth() + 1).padStart(2, '0')}`;
  const privateKey = await generateSigningKey();
  const { publicJwk } = await importSigningKey(keyId, privateKey);

  io.out(`Key id: ${keyId}

Private key (put it in a secret manager; only the sealer and the purge job need it):
${privateKey}

Public key, as JWK (keep it forever in signing.publicKeys, and publish it):
${JSON.stringify(publicJwk)}

In your config:
  signing: {
    current: { keyId: '${keyId}', privateKey: process.env.AUDITEUR_SIGNING_KEY! },
    publicKeys: {
      // The public keys you used before, so their checkpoints still verify.
    },
  },
`);
}

async function verifyBundleCommand(options: CommandOptions, io: CliIo): Promise<number> {
  const keys = options.keys as string | undefined;
  const publicKeys = keys === undefined ? undefined : (JSON.parse(await io.readFile(keys)) as Jwks);
  const anchors = options.anchor as Anchor[] | undefined;
  const report = await verifyBundle(io.readStream(options.bundle as string), {
    ...(publicKeys === undefined ? {} : { publicKeys }),
    ...(anchors === undefined ? {} : { anchors }),
  });

  if (options.json === true) {
    io.out(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    io.out(
      `Checked ${counted(report.checked, 'entry', 'entries')} and ${counted(report.checkpoints, 'checkpoint')} of ${report.tenantId ?? '?'}, sequences ${report.from ?? '?'} to ${report.to ?? '?'}.\n`,
    );

    if (report.purged > 0) {
      io.out(
        `Of those, ${counted(report.purged, 'entry was', 'entries were')} purged, as signed purge records list.\n`,
      );
    }

    for (const problem of report.problems) io.out(`Problem: ${JSON.stringify(problem)}\n`);
    for (const note of report.notes) io.out(`Note: ${note}\n`);

    io.out(report.ok ? 'Bundle: ok\n' : 'Bundle: NOT ok\n');
  }

  return report.ok ? 0 : 1;
}
