import { AuditConfigError, auditeur } from 'auditeur';
import type { Auditeur, RetentionOptions, SigningOptions, UnknownTier } from 'auditeur';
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
  /** From `--keys <file>`: public keys that check signatures, with no private key. */
  publicKeys?: SigningOptions['publicKeys'];
}

/**
 * Builds an instance from the environment: AUDITEUR_KEK (most commands write an entry, some
 * of it encrypted), AUDITEUR_KEK_ID when the app names its KEK, AUDITEUR_PREVIOUS_KEK and
 * AUDITEUR_PREVIOUS_KEK_ID during a rotation, and, for purge, AUDITEUR_SIGNING_KEY and
 * AUDITEUR_SIGNING_KEY_ID.
 */
function instanceFor(
  options: LifecycleOptions,
  connection: LifecycleConnection,
): Auditeur<unknown> {
  const { db, log, io } = connection;
  const kek = io.env.AUDITEUR_KEK;

  if (kek === undefined || kek === '') {
    throw new AuditConfigError("Set AUDITEUR_KEK: this command needs the app's KEK");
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

  const signing: SigningOptions = {
    ...(signs ? { current: { keyId, privateKey } } : {}),
    ...(options.publicKeys === undefined ? {} : { publicKeys: options.publicKeys }),
  };

  const adapterOptions = options.schema === undefined ? {} : { schema: options.schema };

  return auditeur({
    database: postgresAdapter(db.driver, adapterOptions),
    ...(log === null ? {} : { storage: { log: postgresAdapter(log.driver, adapterOptions) } }),
    events: {},
    // The app's KEK id, if it set one: keys wrapped under it are refused under any other id.
    keys: kekId === undefined || kekId === '' ? { kek, ...readWith } : { kek, kekId, ...readWith },
    ...(Object.keys(signing).length === 0 ? {} : { signing }),
    ...(retention === undefined ? {} : { retention }),
  });
}

/** The key IDs whose signatures the command's instance can check. */
function checkable(options: LifecycleOptions, io: Io): Set<string> {
  const ids = new Set(Object.keys(options.publicKeys ?? {}));
  const keyId = io.env.AUDITEUR_SIGNING_KEY_ID;

  if (io.env.AUDITEUR_SIGNING_KEY && keyId) ids.add(keyId);

  return ids;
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
    throw new AuditConfigError("Pass --default-tier: the app's retention.default");
  }

  return { tiers, default: fallback };
}

/** Exit code 1 when entries sit in tiers that --retention does not list, as no purge deletes them. */
function warnUnknownTiers(unknown: UnknownTier[], io: Io): number {
  for (const { tier, count, oldest } of unknown) {
    io.err(
      `Not purged: ${count} ${count === 1 ? 'entry' : 'entries'} in tier "${tier}" (oldest ${oldest ?? 'none'}), which --retention does not list. Add it to --retention.\n`,
    );
  }

  return unknown.length === 0 ? 0 : 1;
}

interface LifecycleConnection {
  /** `--url`: with split storage, the app database. */
  db: Connection;
  /** `--log-url`: with split storage, the log database. */
  log: Connection | null;
  io: Io;
}

export async function runLifecycle(
  name: LifecycleCommand,
  options: LifecycleOptions,
  connection: LifecycleConnection,
): Promise<number> {
  const { io } = connection;
  const audit = instanceFor(options, connection);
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

      case 'holds':
        print(await audit.holds({ active: options.all !== true }));

        return 0;

      case 'certificate': {
        const certificate = await audit.erasureCertificate({ eventId: options.entry as string });

        if (certificate === null) {
          io.err(`No erasure certificate for entry ${String(options.entry)}.\n`);

          return 1;
        }

        print(certificate);

        // erasureCertificate() checks it only with a key it knows: --keys, or the signing key.
        if (!checkable(options, io).has(certificate.keyId)) {
          io.err(
            `Its signature was not checked: pass --keys with your public keys, including ${certificate.keyId}.\n`,
          );
        }

        return 0;
      }

      case 'export-bundle': {
        let first = true;

        for await (const line of audit.exportBundle({
          tenantId: options.tenant!,
          ...(options.from === undefined ? {} : { from: options.from as number }),
          ...(options.to === undefined ? {} : { to: options.to as number }),
          ...(options.entry === undefined ? {} : { eventId: options.entry as string }),
        })) {
          if (first) {
            first = false;

            const { from, to } = JSON.parse(line) as { from: number; to: number };

            // verify --bundle refuses a bundle with no entries, so do not hand one out.
            if (to < from) {
              io.err(`Nothing sealed in ${options.tenant!} from sequence ${from}.\n`);

              return 1;
            }
          }

          io.out(line);
        }

        return 0;
      }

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

        if (report.cleanedUp > 0) {
          io.out(
            `Cleaned up after ${report.cleanedUp} ${report.cleanedUp === 1 ? 'purge' : 'purges'}.\n`,
          );
        }

        return warnUnknownTiers(report.unknownTiers, io);
      }

      case 'rewrap-keys': {
        const batch = options.batch === undefined ? undefined : Number(options.batch);
        const report = await audit.rewrapKeys(batch === undefined ? {} : { batchSize: batch });
        const total = report.tenants.reduce((sum, tenant) => sum + tenant.count, 0);
        const tenants = report.tenants.length;

        io.out(
          `Rewrapped ${total} ${total === 1 ? 'key' : 'keys'} in ${tenants} ${tenants === 1 ? 'tenant' : 'tenants'} with ${report.kekId}.\n`,
        );

        return 0;
      }

      case 'retention': {
        const report = await audit.retentionReport();

        for (const tier of report.tiers) {
          io.out(
            `${tier.tier}: keeps ${tier.keep}, ${tier.count} ${tier.count === 1 ? 'entry' : 'entries'}, oldest ${tier.oldest ?? 'none'}\n`,
          );
        }

        return warnUnknownTiers(report.unknownTiers, io);
      }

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
