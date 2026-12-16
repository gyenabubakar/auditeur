import { currentStore } from '~/context.ts';
import { byName } from '~/named-methods.ts';
import { sha256Hex } from '~/seal-hash.ts';
import type { AuditReader } from '~/auditeur-types.ts';
import type { JsonObject } from '~/canonicalize.ts';
import type { AuditContext, AuditEvent, EventMap } from '~/events/index.ts';
import { exportLines, toStream } from './export.ts';
import { normalizeFilter } from './filter.ts';
import { AuditLogExported, AuditLogViewed } from './internal-events.ts';
import { loggedFilter, prepareRead, readPage } from './read.ts';
import type { ExportOptions } from './export.ts';
import type { PreparedRead, QueryOptions, QueryPage, ReadDeps } from './read.ts';

/** What an `audit_log.*` entry about a read holds. */
interface ReadInput {
  metadata: JsonObject;
  idempotencyKey?: string;
}

/** The `audit_log.*` entry about a read. */
export interface ReadRecord extends ReadInput {
  event: AuditEvent;
}

export interface ReaderDeps {
  read: ReadDeps;
  /** Writes `event` with `context` bound in. */
  log(context: AuditContext, event: AuditEvent, input: ReadInput): Promise<unknown>;
}

const READ_LOG_WINDOW_MS = 10 * 60_000;

/** The read methods as `bound`, or else the current context, reads them. */
export function readerFor(
  deps: ReaderDeps,
  bound: AuditContext | null,
  events: EventMap,
): AuditReader {
  function who(): AuditContext | undefined {
    return bound ?? currentStore()?.context;
  }

  return {
    query: (queryOptions = {}) => query(deps, queryOptions, who()),
    read: byName(events, (event) => (given: QueryOptions = {}) => {
      const filter = { ...normalizeFilter(given.filter ?? {}), action: [event.action] };

      return query(deps, { ...given, filter }, who()) as never;
    }),
    export: (exportOptions) => exportAs(deps, exportOptions, who()),
    exportStream: (exportOptions) => exportStreamAs(deps, exportOptions, who()),
  };
}

export async function query(
  deps: ReaderDeps,
  queryOptions: QueryOptions,
  reader: AuditContext | undefined,
): Promise<QueryPage> {
  const read = await prepareRead(deps.read, { ...queryOptions, reader }, 'query');
  const page = await readPage(deps.read, read, queryOptions);
  const order = queryOptions.order ?? 'newest';
  const filterText = await loggedFilter(deps.read, read);
  // One entry per reader and filter per 10 minutes, so paging does not flood the log.
  const window = Math.floor(Date.now() / READ_LOG_WINDOW_MS);
  const dedupe = await sha256Hex(
    JSON.stringify([read.reader?.actor ?? null, filterText, order, window]),
  );

  await recordRead(deps, read, {
    event: AuditLogViewed,
    metadata: { filter: filterText, order, count: page.entries.length },
    idempotencyKey: `audit_log.viewed:${dedupe.slice(0, 40)}`,
  });

  return page;
}

async function* exportAs(
  deps: ReaderDeps,
  exportOptions: ExportOptions,
  reader: AuditContext | undefined,
): AsyncGenerator<string> {
  yield* exportPrepared(
    deps,
    exportOptions,
    await prepareRead(deps.read, { ...exportOptions, reader }, 'export'),
  );
}

/**
 * Checks the read before it returns the stream, so a refused or bad export throws here and a
 * handler can answer 403 or 400 instead of a broken download.
 */
async function exportStreamAs(
  deps: ReaderDeps,
  exportOptions: ExportOptions,
  reader: AuditContext | undefined,
): Promise<ReadableStream<Uint8Array>> {
  const read = await prepareRead(deps.read, { ...exportOptions, reader }, 'export');

  return toStream(exportPrepared(deps, exportOptions, read));
}

async function* exportPrepared(
  deps: ReaderDeps,
  exportOptions: ExportOptions,
  read: PreparedRead,
): AsyncGenerator<string> {
  const run = { count: 0 };
  let complete = false;

  try {
    yield* exportLines(deps.read, read, {
      ...exportOptions,
      run,
      exportedAt: await deps.read.db.now(),
    });
    complete = true;
  } finally {
    // Every read of the log is logged, also one the reader stopped early or that failed:
    // the entries already sent were read.
    await recordRead(deps, read, {
      event: AuditLogExported,
      metadata: {
        filter: await loggedFilter(deps.read, read),
        format: exportOptions.format,
        count: run.count,
        complete,
      },
    });
  }
}

/**
 * A bundle holds entry bodies, so it is checked and logged like any other export: `authorize`
 * runs first, and a context of one tenant cannot export another without `crossTenant`.
 */
export async function* loggedBundle(
  deps: ReaderDeps,
  tenantId: string,
  lines: (tenantId: string) => AsyncGenerator<string>,
): AsyncGenerator<string> {
  const read = await prepareRead(
    deps.read,
    { tenantId, reader: currentStore()?.context },
    'export',
  );
  let count = 0;
  let complete = false;

  try {
    for await (const line of lines(read.tenantId)) {
      count += 1;
      yield line;
    }

    complete = true;
  } finally {
    await recordRead(deps, read, {
      event: AuditLogExported,
      metadata: { filter: '', format: 'bundle', count, complete },
    });
  }
}

/** Writes an `audit_log.*` entry as the reader, in the tenant read. */
export async function recordRead(
  deps: ReaderDeps,
  read: PreparedRead,
  record: ReadRecord,
): Promise<void> {
  const reader = read.reader;
  const { event, ...input } = record;

  await deps.log(
    {
      tenantId: read.tenantId,
      actor: reader?.actor ?? { type: 'system', name: 'unknown reader' },
      ...(reader?.requestId === undefined ? {} : { requestId: reader.requestId }),
      ...(reader?.origin === undefined ? {} : { origin: reader.origin }),
    },
    event,
    input,
  );
}
