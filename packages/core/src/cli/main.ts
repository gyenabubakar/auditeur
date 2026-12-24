#!/usr/bin/env node
import { AuditError } from '~/errors.ts';
import { moduleUrl } from './module-url.ts';
import { runCli } from './run.ts';
import type { DatabaseCli, DatabaseName } from './run.ts';

/** What the `/cli` entry of a database's package exports. */
interface DatabaseCliModule {
  databaseCommands(): DatabaseCli;
}

/**
 * The CLI of `@auditeur/<name>`. Found next to this package first, then in the project the
 * command runs in: package managers that keep each package's folder apart (pnpm) may not put
 * the two side by side.
 */
async function databaseCli(name: DatabaseName): Promise<DatabaseCliModule | null> {
  // A variable, so bundlers leave the import alone: the package is optional.
  const entry = `@auditeur/${name}/cli`;

  try {
    return (await import(entry)) as DatabaseCliModule;
  } catch (error) {
    // Only "not found here" moves on: a real error in the package must show.
    if ((error as { code?: string }).code !== 'ERR_MODULE_NOT_FOUND') throw error;
  }

  // oxlint-disable-next-line import/no-nodejs-modules -- the command line runs on Node
  const { readFile } = await import('node:fs/promises');
  // oxlint-disable-next-line import/no-nodejs-modules -- the command line runs on Node
  const { fileURLToPath, pathToFileURL } = await import('node:url');
  let folder = pathToFileURL(`${process.cwd()}/`);

  for (;;) {
    const root = new URL(`node_modules/@auditeur/${name}/`, folder);
    const manifest = await readFile(fileURLToPath(new URL('package.json', root)), 'utf8').catch(
      () => null,
    );

    if (manifest !== null) {
      const file = (JSON.parse(manifest) as PackageManifest).exports['./cli']!.import;

      return (await import(new URL(file, root).href)) as DatabaseCliModule;
    }

    const parent = new URL('..', folder);

    if (parent.href === folder.href) return null;

    folder = parent;
  }
}

interface PackageManifest {
  exports: Record<string, { import: string }>;
}

try {
  process.exitCode = await runCli(process.argv.slice(2), {
    out: (text) => process.stdout.write(text),
    err: (text) => process.stderr.write(text),
    // oxlint-disable-next-line import/no-nodejs-modules -- the command line runs on Node
    readFile: async (path) => (await import('node:fs/promises')).readFile(path, 'utf8'),
    readStream: (path) => {
      async function* stream() {
        // oxlint-disable-next-line import/no-nodejs-modules -- the command line runs on Node
        const { createReadStream } = await import('node:fs');

        yield* createReadStream(path, { encoding: 'utf8' });
      }

      return stream();
    },
    database: async (name) => (await databaseCli(name))?.databaseCommands() ?? null,
    now: () => new Date(),
    env: process.env,
    stopSignal: () =>
      new Promise<void>((resolve) => {
        process.once('SIGINT', () => resolve());
        process.once('SIGTERM', () => resolve());
      }),
    loadModule: async (path) => {
      return import(moduleUrl(path));
    },
    writeFile: async (path, content) => {
      // oxlint-disable-next-line import/no-nodejs-modules -- the command line runs on Node
      const { mkdir, open } = await import('node:fs/promises');
      const folder = path.slice(0, path.lastIndexOf('/'));

      if (folder !== '') await mkdir(folder, { recursive: true });

      const file = await open(path, 'w');

      try {
        for await (const chunk of content) await file.write(chunk);
      } finally {
        await file.close();
      }
    },
  });
} catch (error) {
  // An error Auditeur raised on purpose is shown without a stack trace.
  const message =
    error instanceof AuditError ? error.message : String((error as Error).stack ?? error);

  process.stderr.write(`auditeur: ${message}\n`);
  process.exitCode = 1;
}

// A command is done when runCli returns (seal --watch waits for its stop signal first). A
// connection the app's own module opened, for coverage or evidence, would keep Node running:
// exit once what was written has reached stdout and stderr.
process.stdout.write('', () => {
  process.stderr.write('', () => process.exit(process.exitCode ?? 0));
});
