import type { Command } from 'commander';
import { counted } from '~/plural.ts';
import type { Auditeur } from '~/auditeur-types.ts';
import { CONFIG_HELP, instanceFrom, positive } from './compliance-commands.ts';
import type { CliIo, CommandOptions } from './run.ts';

/** The exit code a command sets, when it is not 0. */
interface Exit {
  code: number;
}

interface Worker {
  name: string;
  description: string;
  /** One run: what it did, as a line, and the errors to report. */
  once(audit: Auditeur<unknown>, limit: LimitOption): Promise<[string, unknown[]]>;
  start(audit: Auditeur<unknown>, options: LoopStart): { stop(): Promise<void> };
}

interface LimitOption {
  limit?: number;
}

interface LoopStart extends LimitOption {
  intervalMs?: number;
  onError(error: unknown): void;
}

const WORKERS: Worker[] = [
  {
    name: 'deliver',
    description:
      'Send streams and alerts, and close coalescing windows, with the destinations in your config',
    async once(audit, limit) {
      const run = await audit.deliver(limit);

      return [
        `Sent ${counted(run.sent, 'stream')}, ${run.failed} failed, ${counted(run.alerts, 'alert')}.`,
        run.errors,
      ];
    },
    start: (audit, options) => audit.startDelivery(options),
  },
  {
    name: 'forward',
    description: 'Split storage: copy entries from the outbox to the log database',
    async once(audit, limit) {
      const run = await audit.forward(limit);

      return [`Forwarded ${counted(run.forwarded, 'entry', 'entries')}.`, []];
    },
    start: (audit, options) => audit.startForwarder(options),
  },
];

/**
 * `deliver` and `forward`: the workers the sealer does not run. They need the app's events,
 * keys and destinations, so they run on the instance from `--config`.
 */
export function workerCommands(cli: Command, io: CliIo, exit: Exit): void {
  for (const worker of WORKERS) {
    cli
      .command(worker.name)
      .description(worker.description)
      .requiredOption('--config <module>', CONFIG_HELP)
      .option('--watch', 'keep running until stopped')
      .option(
        '--interval <ms>',
        'with --watch: the wait when nothing is left (default: 2000)',
        positive,
      )
      .option('--limit <n>', 'the most entries per batch', positive)
      .action(async (options: CommandOptions) => {
        const audit = await instanceFrom(io, String(options.config));
        const limit: LimitOption =
          options.limit === undefined ? {} : { limit: options.limit as number };

        if (options.watch !== true) {
          const [line, errors] = await worker.once(audit, limit);

          io.out(`${line}\n`);
          for (const error of errors) io.err(`auditeur: ${messageOf(error)}\n`);
          if (errors.length > 0) exit.code = 1;

          return;
        }

        const loop = worker.start(audit, {
          ...limit,
          ...(options.interval === undefined ? {} : { intervalMs: options.interval as number }),
          onError: (error) => io.err(`auditeur: ${messageOf(error)}\n`),
        });

        await io.stopSignal();
        await loop.stop();
      });
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
