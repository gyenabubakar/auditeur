import { AuditConfigError, auditeur } from 'auditeur';
import type { Auditeur, RetentionOptions } from 'auditeur';
import type { CommandOptions, LifecycleCommand } from 'auditeur/cli';
import { postgresAdapter } from '~/adapter/postgres-adapter.ts';
import type { Io } from './commands.ts';
import type { Connection } from './connect.ts';

/** What every lifecycle command takes. */
export interface LifecycleOptions extends CommandOptions {
  schema?: string;
  /** Every command but `rewrap-keys`, which covers every tenant. */
  tenant?: string;
  /** Who runs it, for the entry it writes: a person or a ticket, such as `ops:jane`. */
  by: string;
  retention?: string;
  defaultTier?: string;
}

/**
 * Builds an instance from the environment: AUDITEUR_KEK (each command writes an entry, some
 * of it encrypted), AUDITEUR_KEK_ID when the app names its KEK, AUDITEUR_PREVIOUS_KEK and
 * AUDITEUR_PREVIOUS_KEK_ID during a rotation, and, for purge, AUDITEUR_SIGNING_KEY and
 * AUDITEUR_SIGNING_KEY_ID.
 */
function instanceFor(options: LifecycleOptions, db: Connection, io: Io): Auditeur<unknown> {
  const kek = io.env.AUDITEUR_KEK;

  if (kek === undefined || kek === '') {
    throw new AuditConfigError('Set AUDITEUR_KEK: this command writes an entry to the log');
  }

  const previous = io.env.AUDITEUR_PREVIOUS_KEK;
  const previousId = io.env.AUDITEUR_PREVIOUS_KEK_ID;
  const rotating = previous !== undefined && previous !== '';

  if (rotating && (previousId === undefined || previousId === '')) {
    throw new AuditConfigError(
      'Set AUDITEUR_PREVIOUS_KEK_ID too: the id the app gave the previous KEK, such as kek_1',
    );
  }

  const readWith = rotating ? { readWith: [{ kek: previous, kekId: previousId! }] } : {};

  const privateKey = io.env.AUDITEUR_SIGNING_KEY;
  const keyId = io.env.AUDITEUR_SIGNING_KEY_ID;
  const signs =
    privateKey !== undefined && privateKey !== '' && keyId !== undefined && keyId !== '';
  const kekId = io.env.AUDITEUR_KEK_ID;
  const retention = retentionOf(options);

  return auditeur({
    database: postgresAdapter(
      db.driver,
      options.schema === undefined ? {} : { schema: options.schema },
    ),
    events: [],
    // The app's KEK id, if it set one: keys wrapped under it are refused under any other id.
    keys: kekId === undefined || kekId === '' ? { kek, ...readWith } : { kek, kekId, ...readWith },
    ...(signs ? { signing: { current: { keyId, privateKey } } } : {}),
    ...(retention === undefined ? {} : { retention }),
  });
}

/** `--retention standard=1y,noisy=90d --default-tier standard`. */
function retentionOf(options: LifecycleOptions): RetentionOptions | undefined {
  if (options.retention === undefined) return undefined;

  const tiers: Record<string, string> = {};

  for (const part of options.retention.split(',')) {
    const [tier, keep] = part.split('=').map((text) => text.trim());

    if (tier === undefined || keep === undefined || tier === '' || keep === '') {
      throw new AuditConfigError(`--retention: "${part}" is not tier=duration, such as noisy=90d`);
    }

    tiers[tier] = keep;
  }

  const names = Object.keys(tiers);
  const fallback = options.defaultTier ?? (names.length === 1 ? names[0] : undefined);

  if (fallback === undefined) {
    throw new AuditConfigError('Pass --default-tier: the tier of events that name none');
  }

  return { tiers, default: fallback };
}

interface LifecycleConnection {
  db: Connection;
  io: Io;
}

export async function runLifecycle(
  name: LifecycleCommand,
  options: LifecycleOptions,
  connection: LifecycleConnection,
): Promise<number> {
  const { db, io } = connection;
  const audit = instanceFor(options, db, io);
  const context = {
    ...(options.tenant === undefined ? {} : { tenantId: options.tenant }),
    actor: { type: 'system' as const, name: options.by },
  };

  function print(value: unknown) {
    io.out(`${JSON.stringify(value, null, 2)}\n`);
  }

  return audit.context.run(context, async () => {
    switch (name) {
      case 'hold':
        print(
          await audit.hold({
            reason: options.reason as string,
            ...(options.subject === undefined ? {} : { subjectId: options.subject as string }),
            ...(options.filter === undefined ? {} : { filter: options.filter as string }),
          }),
        );

        return 0;

      case 'release':
        print(await audit.release({ holdId: options.hold as string }));

        return 0;

      case 'erase':
        print(
          await audit.erase({
            subjectId: options.subject as string,
            ...(options.ref === undefined ? {} : { requestRef: options.ref as string }),
          }),
        );

        return 0;

      case 'redact':
        print(
          await audit.redact({
            entryId: options.entry as string,
            reason: options.reason as string,
          }),
        );

        return 0;

      case 'purge': {
        const report = await audit.purge({ dryRun: options.dryRun === true });

        for (const tier of report.tiers) {
          if (report.dryRun) {
            io.out(`${tier.tier}: ${tier.count} past retention (before ${tier.before})\n`);
          } else {
            io.out(
              `${tier.tier}: deleted ${tier.deleted} (before ${tier.before})${tier.purgeId === null ? '' : `, record ${tier.purgeId}`}\n`,
            );
          }
        }

        if (report.cleanedUp > 0) io.out(`Cleaned up after ${report.cleanedUp} purges.\n`);

        return 0;
      }

      case 'rewrap-keys': {
        const batch = options.batch === undefined ? undefined : Number(options.batch);
        const report = await audit.rewrapKeys(batch === undefined ? {} : { batchSize: batch });
        const total = report.tenants.reduce((sum, tenant) => sum + tenant.count, 0);

        io.out(
          `Rewrapped ${total} keys in ${report.tenants.length} tenants with ${report.kekId}.\n`,
        );

        return 0;
      }

      case 'retention':
        for (const tier of (await audit.retentionReport()).tiers) {
          io.out(
            `${tier.tier}: keeps ${tier.keep}, ${tier.count} entries, oldest ${tier.oldest ?? 'none'}\n`,
          );
        }

        return 0;

      default:
        for await (const chunk of audit.exportForSubject({
          subjectId: options.subject as string,
        })) {
          io.out(chunk);
        }

        return 0;
    }
  });
}
