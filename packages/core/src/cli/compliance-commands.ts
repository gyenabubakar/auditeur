import { InvalidArgumentError } from 'commander';
import type { Command } from 'commander';
import { AuditConfigError } from '~/errors.ts';
import { counted } from '~/plural.ts';
import type { Auditeur } from '~/auditeur-types.ts';
import type { Coverage, CoverageOptions } from '~/compliance/coverage.ts';
import type { CliIo, CommandOptions } from './run.ts';

/** The exit code a command sets, when it is not 0. */
interface Exit {
  code: number;
}

export const CONFIG_HELP =
  'a module that exports your auditeur instance, as `default` or as `audit` (.js or .mjs; .ts where your Node version runs TypeScript)';

/** `coverage` and `evidence`: they run on the app's own instance, loaded from `--config`. */
export function complianceCommands(cli: Command, io: CliIo, exit: Exit): void {
  cli
    .command('coverage')
    .description('Report what the log misses: pack events never written, unmarked fields, setup')
    .requiredOption('--config <module>', CONFIG_HELP)
    .option('--days <n>', 'how far back to look for entries of each event', positive, 90)
    .option('--tenant <id>', "also read this tenant's newest entries for unmarked fields")
    .option('--by <name>', 'who reads, with --tenant: authorize sees it, and the read is logged')
    .option('--rare <actions>', 'actions that may have no entries for months, comma separated')
    .option('--ci', 'exit 1 when a finding is an error')
    .option('--json', 'print the whole report as JSON')
    .action(async (options: CommandOptions) => {
      const audit = await instanceFrom(io, String(options.config));

      if (options.tenant !== undefined && options.by === undefined) {
        throw new AuditConfigError('--tenant reads entries: pass --by too, to name who reads');
      }

      const request: CoverageOptions = { days: options.days as number };

      if (options.rare !== undefined) {
        request.rare = String(options.rare)
          .split(',')
          .map((action) => action.trim());
      }

      let report: Coverage;

      if (options.tenant === undefined) {
        report = await audit.coverage(request);
      } else {
        report = await audit.context.run(
          {
            tenantId: String(options.tenant),
            actor: { type: 'system', name: String(options.by) },
          },
          () => audit.coverage({ ...request, tenantId: String(options.tenant) }),
        );
      }

      if (options.json === true) {
        io.out(`${JSON.stringify(report, null, 2)}\n`);
      } else {
        for (const finding of report.findings) {
          io.out(`${finding.level.padEnd(7)} ${finding.check.padEnd(11)} ${finding.message}\n`);
        }

        io.out(report.ok ? 'No errors.\n' : 'Errors found.\n');
      }

      if (options.ci === true && !report.ok) exit.code = 1;
    });

  cli
    .command('evidence')
    .description("Answer a pack control's questions over a period, for an auditor")
    .requiredOption('--config <module>', CONFIG_HELP)
    .requiredOption('--tenant <id>', 'the tenant')
    .requiredOption('--pack <id>', 'the pack, such as soc2')
    .requiredOption('--control <id>', 'the control, such as CC6.3')
    .requiredOption('--period <period>', 'such as 2026-03, 2026, or 2026-01-01..2026-04-01')
    .requiredOption('--by <name>', 'who asks, written into the entry it makes')
    .option(
      '--out <folder>',
      'write a folder for the auditor: README, one CSV per question, a bundle',
    )
    .action(async (options: CommandOptions) => {
      const audit = await instanceFrom(io, String(options.config));
      const request = {
        tenantId: String(options.tenant),
        pack: String(options.pack),
        control: String(options.control),
        period: String(options.period),
      };

      const context = {
        tenantId: request.tenantId,
        actor: { type: 'system' as const, name: String(options.by) },
      };

      if (options.out === undefined) {
        const evidence = await audit.context.run(context, () =>
          audit.evidence({ ...request, sample: 0 }),
        );

        io.out(`${JSON.stringify(evidence, null, 2)}\n`);

        return;
      }

      const folder = String(options.out);
      const files = await audit.context.run(context, async () => {
        const written: string[] = [];

        for await (const file of audit.evidenceExport(request)) {
          await io.writeFile(`${folder}/${file.path}`, file.content);
          written.push(file.path);
        }

        return written;
      });

      io.out(`Wrote ${counted(files.length, 'file')} to ${folder}: ${files.join(', ')}\n`);
    });
}

/** The app's instance, from the module at `--config`. */
export async function instanceFrom(io: CliIo, path: string): Promise<Auditeur<unknown>> {
  const loaded = (await io.loadModule(path)) as { default?: unknown; audit?: unknown };
  const audit = loaded.audit ?? loaded.default;

  if (
    typeof audit !== 'object' ||
    audit === null ||
    typeof (audit as Partial<Auditeur<unknown>>).coverage !== 'function'
  ) {
    throw new AuditConfigError(
      `${path} must export your auditeur instance, as default or as audit`,
    );
  }

  return audit as Auditeur<unknown>;
}

export function positive(value: string): number {
  const number = Number(value);

  if (!Number.isSafeInteger(number) || number < 1) {
    throw new InvalidArgumentError('must be a whole number above 0');
  }

  return number;
}
