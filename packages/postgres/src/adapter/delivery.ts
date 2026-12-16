import type {
  AlertState,
  ClaimStreamsQuery,
  CloseCoalesceRequest,
  ClosedWindowsQuery,
  CoalesceHit,
  CoalesceWindow,
  CreateStreamRequest,
  DeleteStreamRequest,
  InsertResult,
  IntakeEntry,
  NewEntry,
  OutboxHealth,
  StoredEntry,
  Stream,
  StreamDelivered,
  StreamFailed,
  StreamLag,
  StreamStatus,
  TenantsQuery,
  UpdateStreamRequest,
} from 'auditeur';
import { DELIVERY } from '~/sql/query-files.ts';
import type { Row } from '~/executor.ts';
import { insertEntries } from './insert.ts';
import { fromBase64, toBase64 } from './sql.ts';
import type { InTransaction } from './lifecycle.ts';
import type { Ctx } from './sql.ts';

function streamOf(row: Row): Stream {
  return {
    tenantId: row.tenant_id!,
    streamId: row.stream_id!,
    destinationType: row.destination_type!,
    config: row.config!,
    filter: row.filter === null || row.filter === undefined ? null : JSON.parse(row.filter),
    pii: row.pii as Stream['pii'],
    cursor: Number(row.cursor),
    status: row.status as Stream['status'],
    failures: Number(row.failures),
    lastError: row.last_error ?? null,
    lastDeliveredAt: row.last_delivered_at ?? null,
    nextAttemptAt: row.next_attempt_at ?? null,
    createdAt: row.created_at!,
  };
}

async function record(
  ctx: Ctx,
  request: CreateStreamRequest | DeleteStreamRequest | UpdateStreamRequest,
) {
  await insertEntries(ctx, [request.entry], request.seal);
}

export function createStream(inTx: InTransaction, request: CreateStreamRequest): Promise<Stream> {
  const { stream } = request;

  return inTx(async (ctx) => {
    const [row] = await ctx.exec.query(DELIVERY(ctx.n, 'create_stream'), [
      stream.tenantId,
      stream.streamId,
      stream.destinationType,
      stream.config,
      stream.filter === null ? null : JSON.stringify(stream.filter),
      stream.pii,
      String(stream.cursor),
    ]);

    await record(ctx, request);

    return streamOf(row!);
  });
}

export function updateStream(
  inTx: InTransaction,
  request: UpdateStreamRequest,
): Promise<Stream | null> {
  const { change } = request;

  return inTx(async (ctx) => {
    const [row] = await ctx.exec.query(DELIVERY(ctx.n, 'update_stream'), [
      request.tenantId,
      request.streamId,
      change.status ?? null,
      change.config ?? null,
      change.destinationType ?? null,
      change.filter === undefined ? 'false' : 'true',
      change.filter === undefined || change.filter === null ? null : JSON.stringify(change.filter),
      change.pii ?? null,
      change.cursor === undefined ? null : String(change.cursor),
    ]);

    if (row === undefined) return null;

    await record(ctx, request);

    return streamOf(row);
  });
}

export function deleteStream(inTx: InTransaction, request: DeleteStreamRequest): Promise<boolean> {
  return inTx(async (ctx) => {
    const rows = await ctx.exec.query(DELIVERY(ctx.n, 'delete_stream'), [
      request.tenantId,
      request.streamId,
    ]);

    if (rows.length === 0) return false;

    await record(ctx, request);

    return true;
  });
}

export async function streams(ctx: Ctx, tenantId: string): Promise<Stream[]> {
  return (await ctx.exec.query(DELIVERY(ctx.n, 'streams'), [tenantId])).map(streamOf);
}

export async function claimStreams(ctx: Ctx, query: ClaimStreamsQuery): Promise<Stream[]> {
  return (
    await ctx.exec.query(DELIVERY(ctx.n, 'claim_streams'), [
      query.now,
      String(query.limit),
      query.until,
    ])
  ).map(streamOf);
}

export async function streamDelivered(ctx: Ctx, delivered: StreamDelivered): Promise<boolean> {
  const rows = await ctx.exec.query(DELIVERY(ctx.n, 'stream_delivered'), [
    delivered.tenantId,
    delivered.streamId,
    String(delivered.from),
    String(delivered.to),
    delivered.sent ? 'true' : 'false',
  ]);

  return rows.length > 0;
}

export function streamFailed(inTx: InTransaction, failed: StreamFailed): Promise<void> {
  return inTx(async (ctx) => {
    const rows = await ctx.exec.query(DELIVERY(ctx.n, 'stream_failed'), [
      failed.tenantId,
      failed.streamId,
      String(failed.from),
      failed.error,
      failed.nextAttemptAt,
      failed.recorded === null ? 'false' : 'true',
    ]);

    // The `failing` entry only with the change it records.
    if (rows.length > 0 && failed.recorded !== null) {
      await insertEntries(ctx, [failed.recorded.entry], failed.recorded.seal);
    }
  });
}

export async function streamLag(ctx: Ctx, limit: number): Promise<StreamLag[]> {
  const rows = await ctx.exec.query(DELIVERY(ctx.n, 'stream_lag'), [String(limit)]);

  return rows.map((row) => ({
    tenantId: row.tenant_id!,
    streamId: row.stream_id!,
    status: row.status as StreamStatus,
    failures: Number(row.failures),
    lastError: row.last_error ?? null,
    lastDeliveredAt: row.last_delivered_at ?? null,
    behind: Number(row.behind),
  }));
}

export async function tenants(ctx: Ctx, options: TenantsQuery): Promise<string[]> {
  const rows = await ctx.exec.query(DELIVERY(ctx.n, 'tenants'), [
    options.after,
    String(options.limit),
  ]);

  return rows.map((row) => row.tenant_id!);
}

export async function alertState(
  ctx: Ctx,
  tenantId: string,
  ruleId: string,
): Promise<AlertState | null> {
  const [row] = await ctx.exec.query(DELIVERY(ctx.n, 'alert_state'), [tenantId, ruleId]);

  if (row === undefined) return null;

  return {
    tenantId: row.tenant_id!,
    ruleId: row.rule_id!,
    cursor: Number(row.cursor),
    lastFiredAt: row.last_fired_at ?? null,
  };
}

export async function setAlertState(ctx: Ctx, state: AlertState): Promise<void> {
  await ctx.exec.query(DELIVERY(ctx.n, 'set_alert_state'), [
    state.tenantId,
    state.ruleId,
    String(state.cursor),
    state.lastFiredAt,
  ]);
}

export async function coalesce(ctx: Ctx, hit: CoalesceHit): Promise<number> {
  const [row] = await ctx.exec.query(DELIVERY(ctx.n, 'coalesce'), [
    hit.tenantId,
    hit.action,
    hit.keyHash,
    hit.windowStart,
    hit.windowEnd,
    String(hit.after),
  ]);

  return Number(row!.count);
}

export async function closedWindows(
  ctx: Ctx,
  options: ClosedWindowsQuery,
): Promise<CoalesceWindow[]> {
  const rows = await ctx.exec.query(DELIVERY(ctx.n, 'closed_windows'), [
    options.before,
    String(options.limit),
  ]);

  return rows.map((row) => ({
    tenantId: row.tenant_id!,
    action: row.action!,
    keyHash: row.key_hash!,
    windowStart: row.window_start!,
    windowEnd: row.window_end!,
    after: Number(row.after),
    count: Number(row.count),
    firstAt: row.first_at!,
    lastAt: row.last_at!,
  }));
}

export function closeWindow(inTx: InTransaction, request: CloseCoalesceRequest): Promise<void> {
  const { window } = request;

  return inTx(async (ctx) => {
    const removed = await ctx.exec.query(DELIVERY(ctx.n, 'close_window'), [
      window.tenantId,
      window.action,
      window.keyHash,
      window.windowStart,
      window.count,
    ]);

    // Closed by another worker, or counted again since it was read: the next run takes it.
    if (removed.length === 0 || request.recorded === null) return;

    if (request.outbox) {
      await insertIntake(ctx, [request.recorded.entry]);
    } else {
      await insertEntries(ctx, [request.recorded.entry], request.recorded.seal);
    }
  });
}

/** A new entry as JSON, its body in base64. */
function entryJson(entry: NewEntry): Record<string, unknown> {
  return { ...entry, body: toBase64(entry.body) };
}

export async function insertIntake(ctx: Ctx, rows: NewEntry[]): Promise<InsertResult[]> {
  if (rows.length === 0) return [];

  const written = await ctx.exec.query(DELIVERY(ctx.n, 'insert_intake'), [
    JSON.stringify(
      rows.map((entry) => ({ tenant_id: entry.tenantId, id: entry.id, entry: entryJson(entry) })),
    ),
  ]);

  return rows.map((row, index) => ({
    entry: storedOf(row, written[index]!.recorded_at!),
    inserted: true,
  }));
}

function storedOf(row: NewEntry, recordedAt: string): StoredEntry {
  return {
    tenantId: row.tenantId,
    id: row.id,
    format: row.format,
    body: row.body.slice(),
    bodyHash: row.bodyHash,
    index: row.index,
    recordedAt,
    seal: null,
  };
}

export async function intake(ctx: Ctx, limit: number): Promise<IntakeEntry[]> {
  const rows = await ctx.exec.query(DELIVERY(ctx.n, 'intake'), [String(limit)]);

  return rows.map((row) => {
    const entry = JSON.parse(row.entry!) as NewEntry & { body: string };

    return { entry: { ...entry, body: fromBase64(entry.body) }, recordedAt: row.recorded_at! };
  });
}

export async function intakeHealth(ctx: Ctx): Promise<OutboxHealth> {
  const [row] = await ctx.exec.query(DELIVERY(ctx.n, 'intake_backlog'), []);

  return {
    pending: Number(row!.pending),
    oldestPendingMs: row!.oldest === null ? null : Number(row!.oldest),
  };
}

export async function deleteIntake(
  ctx: Ctx,
  keys: readonly { tenantId: string; id: string }[],
): Promise<void> {
  if (keys.length === 0) return;

  await ctx.exec.query(DELIVERY(ctx.n, 'delete_intake'), [
    JSON.stringify(keys.map((key) => ({ tenant_id: key.tenantId, id: key.id }))),
  ]);
}
