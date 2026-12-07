import type { InsertResult, NewEntry, StoredEntry } from 'auditeur';
import { appendSeals, lockHead } from './seal.ts';
import { entryColumns, ms, toBase64, toStoredEntry } from './sql.ts';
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

  const n = ctx.n;
  const written = await ctx.exec.query(
    `with input as (
  select x.*, date_trunc('milliseconds', clock_timestamp()) as ts
  from json_to_recordset($1::json) as x(
    ord int, tenant_id text, id text, format smallint, body text, body_hash text,
    action text, actor_type text, actor_id text, affected_user_id text, target_type text,
    target_id text, outcome text, changed_fields text[], request_id text, country text,
    occurred_at timestamptz, idempotency_key text, subjects json, directory json
  )
),
claimed as (
  insert into ${n.idempotency} (tenant_id, idempotency_key, event_id, recorded_at)
  select tenant_id, idempotency_key, id, ts from input
  where idempotency_key is not null
  order by ord
  on conflict do nothing
  returning tenant_id, event_id
),
chosen as (
  select i.* from input i
  where i.idempotency_key is null
     or exists (select 1 from claimed c where c.tenant_id = i.tenant_id and c.event_id = i.id)
),
entries as (
  insert into ${n.events} (
    tenant_id, recorded_at, id, format, body, body_hash, action, actor_type, actor_id,
    affected_user_id, target_type, target_id, outcome, changed_fields, request_id, country,
    occurred_at, idempotency_key
  )
  select tenant_id, ts, id, format, decode(body, 'base64'), decode(body_hash, 'hex'), action,
    actor_type, actor_id, affected_user_id, target_type, target_id, outcome, changed_fields,
    request_id, country, occurred_at, idempotency_key
  from chosen
  order by ord
),
refs as (
  insert into ${n.subjectRefs} (tenant_id, event_id, subject_id, role)
  select c.tenant_id, c.id, s.subject_id, s.role
  from chosen c, json_to_recordset(c.subjects) as s(subject_id text, role text)
  on conflict do nothing
),
directory as (
  insert into ${n.subjects} (tenant_id, subject_id, email_hmac)
  select c.tenant_id, d.subject_id, decode(d.email_hmac, 'hex')
  from chosen c, json_to_recordset(c.directory) as d(subject_id text, email_hmac text)
  on conflict do nothing
)${
      seal
        ? ''
        : `,
queued as (
  insert into ${n.pending} (tenant_id, id, recorded_at)
  select tenant_id, id, ts from chosen
)`
    }
select ord::text as ord, ${ms('ts')} as recorded_at from chosen`,
    [JSON.stringify(rows.map(toInput))],
  );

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

function toInput(row: NewEntry, ord: number): Record<string, unknown> {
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
    country: row.index.country,
    occurred_at: row.index.occurredAt,
    idempotency_key: row.index.idempotencyKey,
    subjects: row.subjects.map((ref) => ({ subject_id: ref.subjectId, role: ref.role })),
    directory: row.directory.map((item) => ({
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
  const found = await ctx.exec.query(
    `${entryColumns(ctx.n)}
join ${ctx.n.idempotency} k
  on k.tenant_id = e.tenant_id and k.event_id = e.id and k.recorded_at = e.recorded_at
join json_to_recordset($1::json) as x(tenant_id text, idempotency_key text)
  on x.tenant_id = k.tenant_id and x.idempotency_key = k.idempotency_key`,
    [JSON.stringify(keys)],
  );

  return new Map(
    found.map((row) => {
      const entry = toStoredEntry(row);

      return [`${entry.tenantId}\u0000${entry.index.idempotencyKey}`, entry];
    }),
  );
}
