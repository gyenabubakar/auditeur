import type { CoalesceWindow, DatabaseAdapter, Recorded } from '~/adapter.ts';
import type { AuditEvent } from '~/events/index.ts';
import { AuditLogCoalesced } from './events.ts';

export interface CoalesceDeps {
  /** Where the counters are: the app's database. */
  db: DatabaseAdapter<unknown>;
  /** With split storage: the summaries go to the outbox, next to the counters. */
  outbox: boolean;
  record(event: AuditEvent, input: Record<string, unknown>, tenantId: string): Promise<Recorded>;
}

/**
 * Writes one `audit_log.coalesced` entry per ended window that held entries back, with the
 * exact count, and removes the window. Run by `deliver()`, in the app: it needs the keys,
 * which a standalone sealer does not have.
 */
export async function closeCoalesceWindows(deps: CoalesceDeps, limit: number): Promise<void> {
  const { db, outbox } = deps;
  const ended = await db.closedCoalesceWindows({ before: await db.now(), limit });

  for (const window of ended) {
    const summary = window.count <= window.after ? null : await coalescedSummary(deps, window);

    await db.closeCoalesceWindow({ window, recorded: summary, outbox });
  }
}

async function coalescedSummary(deps: CoalesceDeps, window: CoalesceWindow): Promise<Recorded> {
  return deps.record(
    AuditLogCoalesced,
    {
      metadata: {
        action: window.action,
        count: window.count,
        written: window.after,
        heldBack: window.count - window.after,
        firstAt: window.firstAt,
        lastAt: window.lastAt,
        windowStart: window.windowStart,
        windowEnd: window.windowEnd,
        keyHash: window.keyHash,
      },
    },
    window.tenantId,
  );
}
