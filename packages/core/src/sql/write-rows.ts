import { INTEGRITY, WRITE } from './dialect.ts';
import type { Ctx, EntryInput, SqlDialect, WriteOptions, Written } from './dialect.ts';

/** What databases that insert rows as parameters do differently. */
export interface RowFormat {
  /** `2026-01-31T10:00:00.000Z` as the database takes a time. */
  time(iso: string): string;
  bytes(bytes: Uint8Array): unknown;
  /** A hash, given in hex. */
  hash(hex: string): unknown;
  /** The end of an insert that keeps a row already there. */
  keep(table: string, column: string): string;
}

interface Item extends EntryInput {
  /** Its place in the list. */
  ord: number;
  /** When it is recorded, as text. */
  at: string;
}

/** The values of a row to insert, and the text it is sorted and compared by. */
interface NewRow {
  key: string;
  values: unknown[];
}

interface NewRows {
  columns: readonly string[];
  rows: readonly NewRow[];
  /** What to do with a row that is already there: by default, fail. */
  end?: string;
}

/**
 * The write path for databases whose `insert` cannot be part of another statement: one
 * statement per table. A failed one undoes only itself, so a savepoint undoes the others: the
 * app may catch the error and commit its transaction.
 */
export function rowWriter(format: RowFormat): SqlDialect['write'] {
  return async (ctx, entries, options) => {
    await ctx.exec.query('savepoint auditeur_write', []);

    try {
      const written = await writeAll({ ctx, format }, entries, options);

      await ctx.exec.query('release savepoint auditeur_write', []);

      return written;
    } catch (error) {
      // Some errors, such as a deadlock, ended the whole transaction, savepoint included.
      await ctx.exec.query('rollback to savepoint auditeur_write', []).catch(() => undefined);

      throw error;
    }
  };
}

interface Writer {
  ctx: Ctx;
  format: RowFormat;
}

async function writeAll(
  w: Writer,
  entries: readonly EntryInput[],
  options: WriteOptions,
): Promise<Written[]> {
  const [clock] = await w.ctx.run(INTEGRITY('now'), []);
  let items: Item[] = entries.map((input, ord) => ({
    ...input,
    ord,
    at: input.recordedAt ?? clock!.now!,
  }));

  if (options.copied) items = await notStored(w, items);

  items = await claimKeys(w, items);

  await insert(w, 'auditeur_events', {
    columns: EVENT_COLUMNS,
    rows: items.map((item) => ({ key: '', values: eventValues(w.format, item) })),
  });

  if (options.queue) {
    await insert(w, 'auditeur_pending', {
      columns: ['tenant_id', 'id', 'recorded_at'],
      rows: items.map((item) =>
        textRow(item.entry.tenantId, item.entry.id, w.format.time(item.at)),
      ),
    });
  }

  await insert(w, 'auditeur_subject_refs', {
    columns: ['tenant_id', 'event_id', 'subject_id', 'role'],
    rows: sortedUnique(
      items.flatMap((item) =>
        item.entry.subjects.map((ref) =>
          textRow(item.entry.tenantId, item.entry.id, ref.subjectId, ref.role),
        ),
      ),
    ),
  });

  await writeDirectory(w, items, options.copied);

  return items.map((item) => ({ ord: item.ord, recordedAt: item.at }));
}

/** Leaves out the entries already stored: a copy from an outbox that was retried. */
async function notStored(w: Writer, items: Item[]): Promise<Item[]> {
  const rows = await w.ctx.run(WRITE('stored'), [
    JSON.stringify(
      items.map((item) => ({ ord: item.ord, tenant_id: item.entry.tenantId, id: item.entry.id })),
    ),
  ]);
  const stored = new Set(rows.map((row) => Number(row.ord)));

  return items.filter((item) => !stored.has(item.ord));
}

/**
 * Claims the idempotency keys, and leaves out each entry whose key another entry holds. The
 * claims go in a fixed order, so two transactions cannot deadlock on them.
 */
async function claimKeys(w: Writer, items: Item[]): Promise<Item[]> {
  const keyed = items.filter((item) => item.entry.index.idempotencyKey !== null);

  if (keyed.length === 0) return items;

  const rows = keyed.map((item) =>
    textRow(
      item.entry.tenantId,
      item.entry.index.idempotencyKey!,
      item.entry.id,
      w.format.time(item.at),
    ),
  );

  await insert(w, 'auditeur_idempotency', {
    columns: ['tenant_id', 'idempotency_key', 'event_id', 'recorded_at'],
    rows: rows.sort(byKey),
    end: w.format.keep('auditeur_idempotency', 'event_id'),
  });

  const claims = await w.ctx.run(WRITE('claims'), [
    JSON.stringify(
      keyed.map((item) => ({
        ord: item.ord,
        tenant_id: item.entry.tenantId,
        idempotency_key: item.entry.index.idempotencyKey,
      })),
    ),
  ]);
  const holders = new Map(claims.map((row) => [Number(row.ord), row.event_id]));

  return items.filter(
    (item) => item.entry.index.idempotencyKey === null || holders.get(item.ord) === item.entry.id,
  );
}

async function writeDirectory(w: Writer, items: Item[], copied: boolean): Promise<void> {
  let rows = items
    .filter((item) => item.withDirectory)
    .flatMap((item) =>
      item.entry.directory.map((person) => ({
        tenantId: item.entry.tenantId,
        at: item.at,
        ...person,
      })),
    );

  if (rows.length === 0) return;

  if (copied) {
    const found = await w.ctx.run(WRITE('erased'), [
      JSON.stringify(
        rows.map((row, ord) => ({
          ord,
          tenant_id: row.tenantId,
          subject_id: row.subjectId,
          at: w.format.time(row.at),
        })),
      ),
    ]);
    const erased = new Set(found.map((row) => Number(row.ord)));

    rows = rows.filter((_row, ord) => !erased.has(ord));
  }

  await insert(w, 'auditeur_subjects', {
    columns: ['tenant_id', 'subject_id', 'email_hmac'],
    rows: sortedUnique(
      rows.map((row) => ({
        key: keyOf([row.tenantId, row.subjectId, row.emailHmac]),
        values: [row.tenantId, row.subjectId, w.format.hash(row.emailHmac)],
      })),
    ),
    end: w.format.keep('auditeur_subjects', 'subject_id'),
  });
}

const EVENT_COLUMNS = [
  'tenant_id',
  'id',
  'recorded_at',
  'format',
  'body',
  'body_hash',
  'action',
  'actor_type',
  'actor_id',
  'affected_user_id',
  'target_type',
  'target_id',
  'outcome',
  'changed_fields',
  'request_id',
  'call_id',
  'agent_id',
  'agent_name',
  'country',
  'occurred_at',
  'idempotency_key',
  'tier',
];

function eventValues(format: RowFormat, item: Item): unknown[] {
  const { entry, at } = item;
  const { index } = entry;

  return [
    entry.tenantId,
    entry.id,
    format.time(at),
    String(entry.format),
    format.bytes(entry.body),
    format.hash(entry.bodyHash),
    index.action,
    index.actorType,
    index.actorId,
    index.affectedUserId,
    index.targetType,
    index.targetId,
    index.outcome,
    JSON.stringify(index.changedFields),
    index.requestId,
    index.callId,
    index.agentId,
    index.agentName,
    index.country,
    index.occurredAt === null ? null : format.time(index.occurredAt),
    index.idempotencyKey,
    index.tier,
  ];
}

/** How many rows one statement inserts: few sizes, since a driver prepares each one apart. */
const BATCHES = [100, 10, 1];

async function insert(w: Writer, table: string, added: NewRows): Promise<void> {
  const { columns, rows, end = '' } = added;
  const row = `(${columns.map(() => '?').join(', ')})`;
  let at = 0;

  for (const size of BATCHES) {
    const values = Array.from({ length: size }, () => row).join(', ');
    const sql = `insert into ${table} (${columns.join(', ')}) values ${values} ${end}`;

    for (; rows.length - at >= size; at += size) {
      await w.ctx.exec.query(
        sql,
        rows.slice(at, at + size).flatMap((item) => item.values),
      );
    }
  }
}

function keyOf(values: readonly string[]): string {
  return values.join('\u0000');
}

function textRow(...values: string[]): NewRow {
  return { key: keyOf(values), values };
}

function byKey(a: NewRow, b: NewRow): number {
  if (a.key === b.key) return 0;

  return a.key < b.key ? -1 : 1;
}

function sortedUnique(rows: NewRow[]): NewRow[] {
  return [...new Map(rows.map((row) => [row.key, row])).values()].sort(byKey);
}
