import { sealHash } from 'auditeur';
import type { Seal, SealResult } from 'auditeur';
import { ms } from './sql.ts';
import type { Ctx } from './sql.ts';

interface Head {
  sequence: number;
  hash: string | null;
}

interface Sealable {
  id: string;
  recordedAt: string;
  bodyHash: string;
}

export interface Chain {
  head: Head;
  entries: Sealable[];
  /** The entries are in the sealer's queue, and leave it. Inline entries never enter it. */
  queued: boolean;
}

interface NewSeal {
  sequence: number;
  event_id: string;
  prev_hash: string | null;
  hash: string;
}

/** The tenant's chain head, created if missing, and locked until the transaction ends. */
export async function lockHead(ctx: Ctx, tenantId: string): Promise<Head> {
  const [row] = await ctx.exec.query(
    `insert into ${ctx.n.heads} (tenant_id, sequence, hash) values ($1, 0, null)
on conflict (tenant_id) do update set tenant_id = excluded.tenant_id
returning sequence::text as sequence, encode(hash, 'hex') as hash`,
    [tenantId],
  );

  return { sequence: Number(row!.sequence), hash: row!.hash ?? null };
}

/**
 * Links `entries` into the chain after `head`, in the order given, and writes their seals.
 * Must run while the head is locked. Returns each entry's seal by id.
 */
export async function appendSeals(
  ctx: Ctx,
  tenantId: string,
  chain: Chain,
): Promise<Map<string, Seal>> {
  const seals: NewSeal[] = [];
  let sequence = chain.head.sequence;
  let hash = chain.head.hash;

  for (const entry of chain.entries) {
    const next = await sealHash({
      tenantId,
      sequence: sequence + 1,
      eventId: entry.id,
      recordedAt: entry.recordedAt,
      bodyHash: entry.bodyHash,
      prevHash: hash,
    });

    seals.push({ sequence: sequence + 1, event_id: entry.id, prev_hash: hash, hash: next });
    sequence += 1;
    hash = next;
  }

  const rows = await ctx.exec.query(
    `with sealed as (
  insert into ${ctx.n.seals} (tenant_id, sequence, event_id, prev_hash, hash)
  select $1, x.sequence, x.event_id, decode(x.prev_hash, 'hex'), decode(x.hash, 'hex')
  from json_to_recordset($2::json) as x(sequence bigint, event_id text, prev_hash text, hash text)
  returning event_id, sealed_at
),${
      chain.queued
        ? `
unqueued as (
  delete from ${ctx.n.pending} where tenant_id = $1 and id in (select event_id from sealed)
),`
        : ''
    }
moved as (
  update ${ctx.n.heads} set sequence = $3::bigint, hash = decode($4, 'hex') where tenant_id = $1
)
select event_id, ${ms('sealed_at')} as sealed_at from sealed`,
    [tenantId, JSON.stringify(seals), String(sequence), hash],
  );
  const sealedAt = new Map(rows.map((row) => [row.event_id!, row.sealed_at!]));

  return new Map(
    seals.map((seal) => [
      seal.event_id,
      {
        sequence: seal.sequence,
        prevHash: seal.prev_hash,
        hash: seal.hash,
        sealedAt: sealedAt.get(seal.event_id)!,
      },
    ]),
  );
}

/**
 * The deferred sealer for one tenant, inside its own transaction. Skips the tenant at once
 * if another sealer or an inline writer holds its head.
 */
export async function sealPending(ctx: Ctx, tenantId: string, limit: number): Promise<SealResult> {
  await ctx.exec.query(
    `insert into ${ctx.n.heads} (tenant_id, sequence, hash) values ($1, 0, null)
on conflict (tenant_id) do nothing`,
    [tenantId],
  );

  const [locked] = await ctx.exec.query(
    `select sequence::text as sequence, encode(hash, 'hex') as hash from ${ctx.n.heads}
where tenant_id = $1 for update skip locked`,
    [tenantId],
  );

  if (locked === undefined) {
    const [current] = await ctx.exec.query(
      `select sequence::text as sequence from ${ctx.n.heads} where tenant_id = $1`,
      [tenantId],
    );

    return { sealed: 0, lastSequence: lastSequence(Number(current?.sequence ?? 0)) };
  }

  const head = { sequence: Number(locked.sequence), hash: locked.hash ?? null };
  const pending = await ctx.exec.query(
    `select p.id, ${ms('p.recorded_at')} as recorded_at, encode(e.body_hash, 'hex') as body_hash
from ${ctx.n.pending} p
join ${ctx.n.events} e on e.tenant_id = p.tenant_id and e.recorded_at = p.recorded_at and e.id = p.id
where p.tenant_id = $1
order by p.recorded_at, p.id
limit $2::int`,
    [tenantId, String(limit)],
  );

  if (pending.length === 0) return { sealed: 0, lastSequence: lastSequence(head.sequence) };

  const entries = pending.map((row) => ({
    id: row.id!,
    recordedAt: row.recorded_at!,
    bodyHash: row.body_hash!,
  }));

  await appendSeals(ctx, tenantId, { head, entries, queued: true });

  return { sealed: entries.length, lastSequence: head.sequence + entries.length };
}

function lastSequence(sequence: number): number | null {
  return sequence === 0 ? null : sequence;
}
