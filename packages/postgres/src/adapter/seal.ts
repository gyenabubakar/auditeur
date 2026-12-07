import { sealHash } from 'auditeur';
import type { Seal, SealResult } from 'auditeur';
import { SEAL } from '~/sql/query-files.ts';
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
  const [row] = await ctx.exec.query(SEAL(ctx.n, 'lock_head'), [tenantId]);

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
    chain.queued ? SEAL(ctx.n, 'append') : SEAL(ctx.n, 'append', { unqueue: '' }),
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
  await ctx.exec.query(SEAL(ctx.n, 'create_head'), [tenantId]);

  const [locked] = await ctx.exec.query(SEAL(ctx.n, 'try_lock_head'), [tenantId]);

  if (locked === undefined) {
    const [current] = await ctx.exec.query(SEAL(ctx.n, 'head_sequence'), [tenantId]);

    return { sealed: 0, lastSequence: lastSequence(Number(current?.sequence ?? 0)) };
  }

  const head = { sequence: Number(locked.sequence), hash: locked.hash ?? null };
  const pending = await ctx.exec.query(SEAL(ctx.n, 'queued'), [tenantId, String(limit)]);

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
