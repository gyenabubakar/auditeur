import type { DatabaseAdapter } from './adapter.ts';
import type { AnchorHealth, Health, SealingMode } from './auditeur-types.ts';
import type { Anchor, Keyring } from './integrity/index.ts';

export interface HealthDeps {
  db: DatabaseAdapter<unknown>;
  keyring(): Promise<Keyring>;
  anchors: readonly Anchor[];
  sealing: SealingMode;
  /** Whether the instance was given a `retention` option. */
  retention: boolean;
}

export const NO_RETENTION =
  'No retention option, so no entry is ever deleted. Choose how long each tier keeps its entries.';

const STALE_WINDOW_MS = 10 * 60_000;

export async function health(deps: HealthDeps): Promise<Health> {
  const { db, anchors } = deps;
  const [adapterHealth, ring, now, streamLag] = await Promise.all([
    db.health(),
    deps.keyring(),
    db.now(),
    db.streamLag(100),
  ]);
  const anchorHealth = await Promise.all(
    anchors.map(async (anchor): Promise<AnchorHealth> => {
      const lag = await db.anchorLag(anchor.name);

      return {
        name: anchor.name,
        behind: lag.behind,
        oldestMs:
          lag.oldestCreatedAt === null ? null : Date.parse(now) - Date.parse(lag.oldestCreatedAt),
      };
    }),
  );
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

  const failing = streamLag.filter((stream) => stream.status === 'failing').length;

  if (failing > 0) {
    warnings.push(`${failing} log stream(s) are failing: their destinations refuse entries.`);
  }

  const stale = await db.closedCoalesceWindows({
    before: new Date(Date.parse(now) - STALE_WINDOW_MS).toISOString(),
    limit: 1,
  });

  if (stale.length > 0) {
    warnings.push(
      'A coalescing window ended over 10 minutes ago and has no summary entry yet: run the delivery worker (deliver() or startDelivery()).',
    );
  }

  return {
    sealing: deps.sealing,
    ...adapterHealth,
    signed,
    anchors: anchorHealth,
    streams: streamLag,
    warnings,
  };
}
