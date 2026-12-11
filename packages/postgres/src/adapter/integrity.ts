import type {
  AnchorLag,
  AnchorReceipt,
  ChainHead,
  ChainLink,
  ChainOptions,
  Checkpoint,
  CheckpointRange,
  CheckpointsDueOptions,
  StoredEntry,
} from 'auditeur';
import { INTEGRITY } from '~/sql/query-files.ts';
import type { Row } from '~/executor.ts';
import { fromBase64, toStoredEntry } from './sql.ts';
import type { Ctx } from './sql.ts';

export async function now(ctx: Ctx): Promise<string> {
  const [row] = await ctx.exec.query(INTEGRITY(ctx.n, 'now'), []);

  return row!.now!;
}

export async function chain(
  ctx: Ctx,
  tenantId: string,
  options: ChainOptions,
): Promise<ChainLink[]> {
  const rows = await ctx.exec.query(INTEGRITY(ctx.n, 'chain'), [
    tenantId,
    String(options.fromSequence),
    String(options.limit),
  ]);

  return rows.map((row) => {
    const seal = {
      sequence: Number(row.sequence),
      prevHash: row.prev_hash ?? null,
      hash: row.hash!,
      sealedAt: row.sealed_at!,
    };

    let entry: StoredEntry | null = null;

    if (row.id !== null && row.id !== undefined) {
      entry = {
        tenantId,
        id: row.id,
        format: Number(row.format),
        body: fromBase64(row.body!),
        bodyHash: row.body_hash!,
        index: JSON.parse(row.index!) as StoredEntry['index'],
        recordedAt: row.recorded_at!,
        seal,
      };
    }

    return { ...seal, eventId: row.event_id!, entry };
  });
}

export async function head(ctx: Ctx, tenantId: string): Promise<ChainHead | null> {
  const [row] = await ctx.exec.query(INTEGRITY(ctx.n, 'head'), [tenantId]);

  return row === undefined ? null : { sequence: Number(row.sequence), hash: row.hash! };
}

export async function unsealed(ctx: Ctx, tenantId: string, limit: number): Promise<StoredEntry[]> {
  const rows = await ctx.exec.query(INTEGRITY(ctx.n, 'unsealed'), [tenantId, String(limit)]);

  return rows.map(toStoredEntry);
}

export async function insertCheckpoint(ctx: Ctx, checkpoint: Checkpoint): Promise<void> {
  await ctx.exec.query(INTEGRITY(ctx.n, 'insert_checkpoint'), [
    checkpoint.tenantId,
    String(checkpoint.sequence),
    checkpoint.headHash,
    checkpoint.createdAt,
    checkpoint.keyId,
    base64UrlToBase64(checkpoint.signature),
  ]);
}

export async function checkpoints(
  ctx: Ctx,
  tenantId: string,
  range: CheckpointRange,
): Promise<Checkpoint[]> {
  const rows = await ctx.exec.query(INTEGRITY(ctx.n, 'checkpoints'), [
    tenantId,
    String(range.fromSequence),
    range.toSequence === null ? null : String(range.toSequence),
    String(range.limit),
  ]);

  return rows.map(toCheckpoint);
}

export async function latestCheckpoint(ctx: Ctx, tenantId: string): Promise<Checkpoint | null> {
  const [row] = await ctx.exec.query(INTEGRITY(ctx.n, 'latest_checkpoint'), [tenantId]);

  return row === undefined ? null : toCheckpoint(row);
}

export async function checkpointsDue(ctx: Ctx, due: CheckpointsDueOptions): Promise<string[]> {
  const rows = await ctx.exec.query(INTEGRITY(ctx.n, 'checkpoints_due'), [
    String(due.limit),
    String(due.every),
    String(Math.round(due.maxAgeMs)),
  ]);

  return rows.map((row) => row.tenant_id!);
}

export async function insertAnchorReceipt(ctx: Ctx, receipt: AnchorReceipt): Promise<void> {
  await ctx.exec.query(INTEGRITY(ctx.n, 'insert_receipt'), [
    receipt.anchor,
    receipt.tenantId,
    String(receipt.sequence),
    receipt.receipt,
    String(receipt.disagrees),
  ]);
}

export async function unanchored(ctx: Ctx, anchor: string, limit: number): Promise<Checkpoint[]> {
  const rows = await ctx.exec.query(INTEGRITY(ctx.n, 'unanchored'), [anchor, String(limit)]);

  return rows.map(toCheckpoint);
}

export async function anchorLag(ctx: Ctx, anchor: string): Promise<AnchorLag> {
  const [row] = await ctx.exec.query(INTEGRITY(ctx.n, 'anchor_lag'), [anchor]);

  return {
    behind: Number(row?.behind ?? 0),
    oldestCreatedAt: row?.oldest ?? null,
    disagrees: Number(row?.disagrees ?? 0),
  };
}

function toCheckpoint(row: Row): Checkpoint {
  return {
    tenantId: row.tenant_id!,
    sequence: Number(row.sequence),
    headHash: row.head_hash!,
    createdAt: row.created_at!,
    keyId: row.key_id!,
    signature: base64ToBase64Url(row.signature!),
  };
}

/** Postgres's base64 (with line breaks every 76 characters) as base64url. */
export function base64ToBase64Url(text: string): string {
  return text.replaceAll(/\s/g, '').replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

export function base64UrlToBase64(text: string): string {
  const plain = text.replaceAll('-', '+').replaceAll('_', '/');

  return plain + '='.repeat((4 - (plain.length % 4)) % 4);
}
