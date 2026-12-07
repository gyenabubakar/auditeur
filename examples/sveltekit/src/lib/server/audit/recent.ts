import { auditeurEvents, auditeurSeals } from '@auditeur/postgres/drizzle/schema';
import { and, desc, eq } from 'drizzle-orm';
import { db } from '#lib/server/db/db.ts';

export interface RecentEntry {
  id: string;
  action: string;
  actorId: string | null;
  targetId: string | null;
  outcome: string;
  changedFields: string[];
  recordedAt: string;
  /** `null` until the sealer links the entry into the tenant's hash chain. */
  sequence: number | null;
}

/**
 * The newest entries, from the search columns only: those hold ids, never personal data.
 * Reading and decrypting whole entries is a later part of Auditeur.
 */
export function recentEntries(tenantId: string): Promise<RecentEntry[]> {
  return db
    .select({
      id: auditeurEvents.id,
      action: auditeurEvents.action,
      actorId: auditeurEvents.actorId,
      targetId: auditeurEvents.targetId,
      outcome: auditeurEvents.outcome,
      changedFields: auditeurEvents.changedFields,
      recordedAt: auditeurEvents.recordedAt,
      sequence: auditeurSeals.sequence,
    })
    .from(auditeurEvents)
    .leftJoin(
      auditeurSeals,
      and(
        eq(auditeurSeals.tenantId, auditeurEvents.tenantId),
        eq(auditeurSeals.eventId, auditeurEvents.id),
      ),
    )
    .where(eq(auditeurEvents.tenantId, tenantId))
    .orderBy(desc(auditeurEvents.recordedAt), desc(auditeurEvents.id))
    .limit(20);
}
