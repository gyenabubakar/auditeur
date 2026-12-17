import { runCli } from 'auditeur/cli';
import { databaseCommands } from '~/cli/commands.ts';
import type { Io } from '~/cli/commands.ts';

/** Runs an `auditeur` command line, as the binary does, with this package's commands. */
export function run(argv: string[], io: Io): Promise<number> {
  return runCli(argv, {
    out: io.out,
    err: io.err,
    readFile: io.readFile,
    async *readStream(path) {
      yield await io.readFile(path);
    },
    database: async () => databaseCommands(io),
    now: () => new Date(),
    env: io.env,
    stopSignal: () => io.stopSignal(),
    loadModule: async () => {
      throw new Error('These tests load no module');
    },
    writeFile: async () => {
      throw new Error('These tests write no file');
    },
  });
}
