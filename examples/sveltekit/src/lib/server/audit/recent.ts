import { toText } from 'auditeur';
import { audit } from './audit.ts';

export interface RecentEntry {
  id: string;
  occurredAt: string;
  description: string;
  outcome: string;
  /** `null` until the sealer links the entry into the tenant's hash chain. */
  sequence: number | null;
}

/**
 * The newest member changes, read through Auditeur: decrypted, described, and logged as an
 * `audit_log.viewed` entry (once per 10 minutes for the same reader and filter).
 */
export async function recentEntries(tenantId: string): Promise<RecentEntry[]> {
  const page = await audit.context.run(
    { tenantId, actor: { type: 'system', name: 'members page' } },
    () => audit.query({ filter: 'action:member.*', limit: 20 }),
  );

  return page.entries.map((entry) => ({
    id: entry.id,
    occurredAt: entry.occurredAt,
    description: toText(entry.description),
    outcome: entry.outcome,
    sequence: entry.seal?.sequence ?? null,
  }));
}
