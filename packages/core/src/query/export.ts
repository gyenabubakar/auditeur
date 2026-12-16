import type { ActorView } from '~/types.ts';
import { actorName, isRedacted, toText, userName } from './describe.ts';
import { loggedFilter, readPage } from './read.ts';
import type { PreparedRead, QueryOptions, ReadDeps } from './read.ts';
import type { AuditEntryView } from './view.ts';

export interface ExportOptions extends Omit<QueryOptions, 'cursor' | 'limit'> {
  format: 'csv' | 'ndjson';
}

export interface ExportRun {
  /** Entries written so far. */
  count: number;
}

const PAGE = 1000;

const COLUMNS = [
  'id',
  'occurred_at',
  'recorded_at',
  'action',
  'label',
  'outcome',
  'actor_type',
  'actor_id',
  'actor',
  'target_type',
  'target_id',
  'target',
  'affected_user_id',
  'affected_user',
  'changed_fields',
  'denial_reason',
  'request_id',
  'call_id',
  'agent_id',
  'agent_verified',
  'country',
  'sequence',
  'description',
] as const;

/**
 * The read as CSV or NDJSON, page by page, never as one buffer. `run.count` is the number of
 * entries written once the iteration ends.
 */
export async function* exportLines(
  deps: ReadDeps,
  read: PreparedRead,
  options: ExportOptions & { run: ExportRun; exportedAt: string },
): AsyncGenerator<string> {
  if (options.format === 'csv') {
    yield `# filter: ${await loggedFilter(deps, read)}\n`;
    yield `# exported at: ${options.exportedAt}\n`;
    yield `# exported by: ${readerName(read)}\n`;
    yield `${COLUMNS.join(',')}\n`;
  }

  let cursor: string | null = null;

  do {
    const page = await readPage(deps, read, { ...options, limit: PAGE, cursor });

    for (const view of page.entries) {
      options.run.count += 1;

      yield options.format === 'csv' ? `${csvRow(view)}\n` : `${JSON.stringify(view)}\n`;
    }

    cursor = page.nextCursor;
  } while (cursor !== null);
}

export function readerName(read: PreparedRead): string {
  const actor = read.reader?.actor;

  if (actor === undefined) return 'unknown';

  if ('user' in actor && actor.user !== undefined) return actor.user.id;

  const named = actor as { type: string; name?: string };

  return named.name === undefined ? named.type : `${named.type} ${named.name}`;
}

function csvRow(view: AuditEntryView): string {
  const values: Record<(typeof COLUMNS)[number], unknown> = {
    id: view.id,
    occurred_at: view.occurredAt,
    recorded_at: view.recordedAt,
    action: view.action,
    label: view.label,
    outcome: view.outcome,
    actor_type: view.actor.type,
    actor_id: actorId(view.actor),
    actor: actorName(view.actor),
    target_type: view.target?.type,
    target_id: view.target?.id,
    target: view.target === null ? null : toText([{ kind: 'target', target: view.target }]),
    affected_user_id: view.affectedUser?.id,
    affected_user: view.affectedUser === null ? null : userName(view.affectedUser),
    changed_fields: view.changes?.fields.join(' '),
    denial_reason: view.denialReason,
    request_id: view.requestId,
    call_id: view.callId,
    agent_id: view.actor.type === 'agent' ? view.actor.id : null,
    agent_verified: view.actor.type === 'agent' ? view.actor.verified : null,
    country: view.origin?.country,
    sequence: view.seal?.sequence,
    description: toText(view.description),
  };

  return COLUMNS.map((column) => csvField(values[column])).join(',');
}

function actorId(actor: ActorView): string | null {
  switch (actor.type) {
    case 'user':
      return actor.user.id;

    case 'api_key':
      return actor.key.id;

    case 'impersonation':
      return actor.operator.id;

    case 'agent':
      return actor.onBehalfOf?.id ?? null;

    default:
      return null;
  }
}

/** Lines as UTF-8 bytes, read only as fast as the consumer pulls. */
export function toStream(lines: AsyncGenerator<string>): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();

  return new ReadableStream({
    async pull(controller) {
      const next = await lines.next();

      if (next.done === true) controller.close();
      else controller.enqueue(encoder.encode(next.value));
    },
    async cancel() {
      await lines.return(undefined);
    },
  });
}

/**
 * RFC 4180 quoting. A value a spreadsheet would run as a formula (`=`, `+`, `-`, `@`) gets a
 * leading `'`, so opening an export cannot run anything.
 */
function csvField(value: unknown): string {
  if (value === null || value === undefined) return '';

  let text = isRedacted(value) ? `[${value.$redacted}]` : String(value);

  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;

  return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}
