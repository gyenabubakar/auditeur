import { toText } from 'auditeur';
import type { Member } from '#lib/server/members.ts';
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
 * The newest member changes and sign-ins, read through Auditeur as the signed-in member:
 * decrypted, described, and logged as an `audit_log.viewed` entry (once per 10 minutes for the
 * same reader and filter).
 */
export async function recentEntries(tenantId: string, reader: Member): Promise<RecentEntry[]> {
  const actor = {
    type: 'user' as const,
    user: { id: reader.id, email: reader.email, name: reader.name },
  };

  const page = await audit
    .bind({ tenantId, actor })
    .query({ filter: 'action:member.* action:auth.*', limit: 20 });

  return page.entries.map((entry) => ({
    id: entry.id,
    occurredAt: entry.occurredAt,
    description: toText(entry.description),
    outcome: entry.outcome,
    sequence: entry.seal?.sequence ?? null,
  }));
}
