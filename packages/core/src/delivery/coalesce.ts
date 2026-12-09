import { decryptValue } from '~/crypto.ts';
import type { CoalesceWindow, DatabaseAdapter, KeyStore, Recorded } from '~/adapter.ts';
import type { AuditEvent, EventHandle } from '~/events/index.ts';
import { AuditLogCoalesced } from './events.ts';

export interface CoalesceDeps {
  db: DatabaseAdapter<unknown>;
  keyStore(): Promise<KeyStore<unknown>>;
  /** The instance's events, by action, for each window's `after`. */
  events: ReadonlyMap<string, EventHandle>;
  record(event: AuditEvent, input: Record<string, unknown>, tenantId: string): Promise<Recorded>;
}

/**
 * Writes one `audit_log.coalesced` entry per ended window that held entries back, with the
 * exact count, and removes the window. Run by `deliver()`, in the app: it needs the events'
 * options and the keys, which a standalone sealer does not have.
 */
export async function closeCoalesceWindows(deps: CoalesceDeps, limit: number): Promise<void> {
  const { db } = deps;
  const ended = await db.closedCoalesceWindows({ before: await db.now(), limit });

  for (const window of ended) {
    const after = deps.events.get(window.action)?.options.coalesce?.after ?? 0;
    const summary = window.count <= after ? null : await coalescedSummary(deps, window, after);

    await db.closeCoalesceWindow({ window, recorded: summary });
  }
}

async function coalescedSummary(
  deps: CoalesceDeps,
  window: CoalesceWindow,
  after: number,
): Promise<Recorded> {
  const keys = await (
    await deps.keyStore()
  ).keysFor(null, window.tenantId, {
    subjects: [],
    tenant: ['config'],
    entry: false,
  });
  const key = await decryptValue(keys.tenant.get('config')!, JSON.parse(window.key), {
    tenantId: window.tenantId,
    eventId: window.keyHash,
    path: '/coalesce',
  });

  return deps.record(
    AuditLogCoalesced,
    {
      metadata: {
        action: window.action,
        count: window.count,
        written: after,
        heldBack: window.count - after,
        firstAt: window.firstAt,
        lastAt: window.lastAt,
        windowStart: window.windowStart,
        windowEnd: window.windowEnd,
        keyHash: window.keyHash,
        key,
      },
    },
    window.tenantId,
  );
}
