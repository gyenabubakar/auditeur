import { counted } from './plural.ts';
import type { DatabaseAdapter } from './adapter.ts';
import type { AnchorHealth, Health, SealingMode } from './auditeur-types.ts';
import type { Anchor, Keyring } from './integrity/index.ts';

export interface HealthDeps {
  /** Where the log is: `storage.log`, else `database`. */
  db: DatabaseAdapter<unknown>;
  /** The app's database: the keys and the coalescing counters. */
  app: DatabaseAdapter<unknown>;
  /** With split storage, `app`, which also holds the outbox. */
  intake: DatabaseAdapter<unknown> | null;
  keyring(): Promise<Keyring>;
  anchors: readonly Anchor[];
  sealing: SealingMode;
  /** Whether the instance was given a `retention` option. */
  retention: boolean;
}

export const NO_RETENTION =
  'No retention option, so no entry is ever deleted. Choose how long each tier keeps its entries.';

const STALE_WINDOW_MS = 10 * 60_000;
const SLOW_OUTBOX_MS = 60_000;

export async function health(deps: HealthDeps): Promise<Health> {
  const { db, app, anchors } = deps;
  const [adapterHealth, appHealth, ring] = await Promise.all([
    db.health(),
    app === db ? null : app.health(),
    deps.keyring(),
  ]);
  const problems = [
    ...adapterHealth.problems,
    ...(appHealth?.problems ?? []).map((problem) => `In the app database: ${problem}`),
  ];
  const signed = ring.verifiers.size > 0;
  const warnings: string[] = [];

  if (!signed) {
    warnings.push(
      'The log is unsigned: anyone who can write to the database can rewrite a chain without being caught. Set signing.',
    );
  } else if (anchors.length === 0) {
    warnings.push(
      'No anchor is configured: whoever holds both the database and the signing key can rewrite history. Add an anchor.',
    );
  }

  if (!deps.retention) warnings.push(NO_RETENTION);

  const base = { sealing: deps.sealing, ...adapterHealth, problems, signed };

  // The other checks read the tables, and fail on the problems reported above.
  if (problems.length > 0) {
    return { ...base, outbox: null, anchors: [], streams: [], warnings };
  }

  const [now, streamLag, outbox] = await Promise.all([
    db.now(),
    db.streamLag(100),
    deps.intake === null ? null : deps.intake.intakeHealth!(),
  ]);
  const anchorHealth = await Promise.all(
    anchors.map(async (anchor): Promise<AnchorHealth> => {
      const lag = await db.anchorLag(anchor.name);

      return {
        name: anchor.name,
        behind: lag.behind,
        oldestMs:
          lag.oldestCreatedAt === null ? null : Date.parse(now) - Date.parse(lag.oldestCreatedAt),
        disagrees: lag.disagrees,
      };
    }),
  );

  for (const anchor of anchorHealth) {
    if (anchor.disagrees > 0) {
      warnings.push(
        `Anchor ${anchor.name} holds ${counted(anchor.disagrees, 'checkpoint that differs', 'checkpoints that differ')} from the database's: the database was restored from an old backup, or changed. Run verify() with anchors: true to see which.`,
      );
    }
  }

  if (
    outbox !== null &&
    outbox.oldestPendingMs !== null &&
    outbox.oldestPendingMs > SLOW_OUTBOX_MS
  ) {
    warnings.push(
      `The oldest of ${counted(outbox.pending, 'outbox entry', 'outbox entries')} has waited over a minute: run the forwarder (forward() or startForwarder()), and check that it can reach the log database.`,
    );
  }

  const failing = streamLag.filter((stream) => stream.status === 'failing').length;

  if (failing > 0) {
    warnings.push(
      `${counted(failing, 'log stream is', 'log streams are')} failing: their destinations refuse entries.`,
    );
  }

  const appNow = app === db ? now : await app.now();
  const stale = await app.closedCoalesceWindows({
    before: new Date(Date.parse(appNow) - STALE_WINDOW_MS).toISOString(),
    limit: 1,
  });

  if (stale.length > 0) {
    warnings.push(
      'A coalescing window ended over 10 minutes ago and has no summary entry yet: run the delivery worker (deliver() or startDelivery()).',
    );
  }

  return { ...base, outbox, anchors: anchorHealth, streams: streamLag, warnings };
}
