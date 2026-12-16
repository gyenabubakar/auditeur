import type { InsertResult, IntakeEntry, NewEntry, StoredEntry } from 'auditeur';
import { DELIVERY, KEYS, READ, WRITE } from '~/sql/query-files.ts';
import { appendSeals, lockHead } from './seal.ts';
import { toBase64, toStoredEntry } from './sql.ts';
import type { Ctx } from './sql.ts';

/**
 * Writes entries, their subject refs and directory rows, their idempotency claims, and (when
 * not sealing inline) their place in the sealer's queue: one statement, one round trip.
 *
 * A repeated idempotency key never raises: the claim is `on conflict do nothing`, so the app's
 * transaction keeps working, and the original entry is read back in a second statement, which
 * sees what the first one waited for.
 */
export async function insertEntries(
  ctx: Ctx,
  rows: NewEntry[],
  seal: boolean,
): Promise<InsertResult[]> {
  if (rows.length === 0) return [];

  // Inline sealing holds each tenant's chain head until commit. Taking the tenants' key locks
  // first, in order, keeps that wait and the waits of key creation from forming a cycle. So
  // does a new directory row: two transactions that insert them in opposite order would wait
  // for each other's uncommitted rows. Only a tenant with new rows is locked, and only its
  // directory rows are sent: a row deleted since the check belongs to a person erased, who
  // must stay out of the directory, and sending the others could wait without the lock.
  const locked = await newDirectory(ctx, rows, seal);

  if (locked.length > 0) await ctx.exec.query(KEYS(ctx.n, 'lock'), [JSON.stringify(locked)]);

  // Inline entries are sealed below and never enter the sealer's queue.
  const parts = { fresh: '', erased: '', ...(seal ? { queue: '' } : {}) };
  const written = await ctx.exec.query(WRITE(ctx.n, 'insert', parts), [
    JSON.stringify(rows.map((row, ord) => toInput(row, ord, locked.includes(row.tenantId)))),
  ]);

  const recordedAt = new Map(written.map((row) => [Number(row.ord), row.recorded_at!]));
  const results: (InsertResult | null)[] = rows.map((row, ord) => {
    const at = recordedAt.get(ord);

    return at === undefined ? null : { entry: storedOf(row, at), inserted: true };
  });

  if (seal) await sealInline(ctx, results);

  if (results.every((result) => result !== null)) return results as InsertResult[];

  const originals = await originalsOf(ctx, rows);

  return results.map(
    (result, ord) => result ?? { entry: originals.get(claimKey(rows[ord]!))!, inserted: false },
  );
}

/** The tenants to lock: all of them when sealing inline, else those with a new directory row. */
async function newDirectory(ctx: Ctx, rows: NewEntry[], seal: boolean): Promise<string[]> {
  if (seal) return [...new Set(rows.map((row) => row.tenantId))];

  const wanted = rows.flatMap((row) =>
    row.directory.map((item) => ({
      tenant_id: row.tenantId,
      subject_id: item.subjectId,
      email_hmac: item.emailHmac,
    })),
  );

  if (wanted.length === 0) return [];

  const found = await ctx.exec.query(WRITE(ctx.n, 'new_directory'), [JSON.stringify(wanted)]);

  return found.map((row) => row.tenant_id!);
}

/**
 * Stores entries copied from an outbox, with the `recorded_at` they got there, into the
 * sealer's queue. Entries already stored (a copy that was retried) are left out. Returns how
 * many were new.
 */
export async function insertForwarded(ctx: Ctx, items: readonly IntakeEntry[]): Promise<number> {
  if (items.length === 0) return 0;

  await ctx.exec.query(DELIVERY(ctx.n, 'forward_lock'), [ctx.n.events]);

  const written = await ctx.exec.query(
    WRITE(ctx.n, 'insert', {
      fresh: ` and not exists (select 1 from ${ctx.n.events} e where e.tenant_id = x.tenant_id and e.id = x.id)`,
      erased: ` and not exists (select 1 from ${ctx.n.erasures} x where x.tenant_id = c.tenant_id and x.subject_id = d.subject_id and x.erased_at >= c.ts)`,
    }),
    [
      JSON.stringify(
        items.map((item, ord) => ({ ...toInput(item.entry, ord), recorded_at: item.recordedAt })),
      ),
    ],
  );

  return written.length;
}

function toInput(row: NewEntry, ord: number, withDirectory = true): Record<string, unknown> {
  return {
    ord,
    tenant_id: row.tenantId,
    id: row.id,
    format: row.format,
    body: toBase64(row.body),
    body_hash: row.bodyHash,
    action: row.index.action,
    actor_type: row.index.actorType,
    actor_id: row.index.actorId,
    affected_user_id: row.index.affectedUserId,
    target_type: row.index.targetType,
    target_id: row.index.targetId,
    outcome: row.index.outcome,
    changed_fields: row.index.changedFields,
    request_id: row.index.requestId,
    call_id: row.index.callId,
    agent_id: row.index.agentId,
    agent_name: row.index.agentName,
    country: row.index.country,
    occurred_at: row.index.occurredAt,
    idempotency_key: row.index.idempotencyKey,
    tier: row.index.tier,
    subjects: row.subjects.map((ref) => ({ subject_id: ref.subjectId, role: ref.role })),
    directory: (withDirectory ? row.directory : []).map((item) => ({
      subject_id: item.subjectId,
      email_hmac: item.emailHmac,
    })),
  };
}

function storedOf(row: NewEntry, recordedAt: string): StoredEntry {
  return {
    tenantId: row.tenantId,
    id: row.id,
    format: row.format,
    body: row.body.slice(),
    bodyHash: row.bodyHash,
    index: structuredClone(row.index),
    recordedAt,
    seal: null,
  };
}

/** Seals the new entries while holding each tenant's head, tenants in order to avoid deadlocks. */
async function sealInline(ctx: Ctx, results: (InsertResult | null)[]): Promise<void> {
  const entries = results.flatMap((result) => (result === null ? [] : [result.entry]));
  const tenants = [...new Set(entries.map((entry) => entry.tenantId))].sort();

  for (const tenantId of tenants) {
    const own = entries
      .filter((entry) => entry.tenantId === tenantId)
      .sort((a, b) =>
        a.recordedAt === b.recordedAt ? compare(a.id, b.id) : compare(a.recordedAt, b.recordedAt),
      );
    const head = await lockHead(ctx, tenantId);
    const seals = await appendSeals(ctx, tenantId, { head, entries: own, queued: false });

    for (const entry of own) entry.seal = seals.get(entry.id)!;
  }
}

function compare(a: string, b: string): number {
  if (a === b) return 0;

  return a < b ? -1 : 1;
}

function claimKey(row: NewEntry): string {
  return `${row.tenantId}\u0000${row.index.idempotencyKey}`;
}

async function originalsOf(ctx: Ctx, rows: NewEntry[]): Promise<Map<string, StoredEntry>> {
  const keys = rows
    .filter((row) => row.index.idempotencyKey !== null)
    .map((row) => ({ tenant_id: row.tenantId, idempotency_key: row.index.idempotencyKey }));
  const found = await ctx.exec.query(READ(ctx.n, 'by_idempotency_key'), [JSON.stringify(keys)]);

  return new Map(
    found.map((row) => {
      const entry = toStoredEntry(row);

      return [`${entry.tenantId}\u0000${entry.index.idempotencyKey}`, entry];
    }),
  );
}
