import { normalizeFilter, resolveEmails, viewOf } from '~/query/index.ts';
import type { DatabaseAdapter, KeyStore, Recorded, StoredEntry, Stream } from '~/adapter.ts';
import type { AuditEvent } from '~/events/index.ts';
import type { FilterAst, PreparedRead, ReadDeps } from '~/query/index.ts';
import type { AuditEntryView } from '~/query/view.ts';
import { throttleMs } from './alerts.ts';
import { AuditLogStreamFailing } from './events.ts';
import { checkRunLimit } from './loop.ts';
import { destinationOf } from './streams.ts';
import type { AlertRule } from './alerts.ts';
import type { StreamsOptions } from './hosts.ts';
import type { DestinationTypes } from './streams.ts';

export interface DeliverOptions {
  /** The most entries per batch. Defaults to 500. */
  limit?: number;
}

export interface DeliveryRun {
  /** Streams that sent a batch in this run. */
  sent: number;
  /** Streams whose send failed: they retry later, more slowly each time. */
  failed: number;
  /** Alert rules that sent. */
  alerts: number;
  /** `true` when a stream may have more to send right away. */
  more: boolean;
  /** What went wrong, for logging. A failure never stops the run. */
  errors: Error[];
}

export interface DeliveryDeps {
  db: DatabaseAdapter<unknown>;
  keyStore(): Promise<KeyStore<unknown>>;
  read: ReadDeps;
  alerts: readonly AlertRule[];
  destinations: DestinationTypes;
  streams: StreamsOptions;
  record(event: AuditEvent, input: Record<string, unknown>, tenantId: string): Promise<Recorded>;
  /** Writes the summary entry of each ended coalescing window. */
  closeCoalesceWindows(): Promise<void>;
}

const DEFAULT_BATCH = 500;
const STREAMS_PER_RUN = 100;
const STREAM_CONCURRENCY = 10;
/**
 * How long a run holds the streams it claimed. Each send times out after 30 s, so a run
 * usually ends within it; a worker that dies leaves its streams to others after this time. A
 * run that takes longer can see another worker send the same batch: at least once allows it.
 */
const CLAIM_MS = 5 * 60_000;
const TENANTS_PAGE = 100;
/** Failures in a row after which a stream is `failing`, and an entry says so. */
const FAILING_AFTER = 5;
const FIRST_RETRY_MS = 1000;
const LONGEST_RETRY_MS = 15 * 60_000;

/** One run's shared state. */
interface Run {
  deps: DeliveryDeps;
  keyStore: KeyStore<unknown>;
  limit: number;
  now: string;
  report: DeliveryRun;
}

/** What a stream or rule reads: matching sealed entries after its cursor, up to the head. */
interface Page {
  rows: StoredEntry[];
  /** Where the cursor goes once this page is handled. */
  to: number;
  full: boolean;
}

interface PageWhere {
  tenantId: string;
  filter: FilterAst;
  cursor: number;
}

async function pageOf(run: Run, where: PageWhere): Promise<Page | null> {
  const head = await run.deps.db.head(where.tenantId);

  // Read first: entries sealed after it get later sequences, so skipping to it misses none.
  if (head === null || head.sequence <= where.cursor) return null;

  const found = await run.deps.db.query(where.tenantId, {
    filter: where.filter,
    order: 'sequence',
    limit: run.limit,
    after: { sequence: where.cursor },
  });
  const full = found.length === run.limit;
  const rows = found.filter((row) => row.seal!.sequence <= head.sequence);

  return { rows, full, to: full && rows.length > 0 ? rows.at(-1)!.seal!.sequence : head.sequence };
}

function viewsOf(run: Run, rows: StoredEntry[], read: PreparedRead): Promise<AuditEntryView[]> {
  return Promise.all(
    rows.map((row) =>
      viewOf(run.deps.read, row, { keyStore: run.keyStore, read, locale: undefined }),
    ),
  );
}

function readOf(tenantId: string, pii: 'mask' | 'decrypt'): PreparedRead {
  return { tenantId, filter: {}, reader: undefined, permission: { pii, sensitive: 'mask' } };
}

/** How long to wait after this many failures in a row. */
function retryDelayMs(failures: number): number {
  const backoff = Math.min(FIRST_RETRY_MS * 2 ** (failures - 1), LONGEST_RETRY_MS);

  // Jitter, so streams that failed together do not all retry together.
  return backoff * (0.5 + Math.random() * 0.5);
}

/**
 * Alert failures in a row, by tenant and rule. Kept in memory, per database: a loop that restarts
 * tries again at once, and a cron job runs at its own pace.
 */
const alertFailures = new WeakMap<object, Map<string, { count: number; retryAt: number }>>();

async function streamFailed(run: Run, stream: Stream, error: unknown): Promise<void> {
  const failures = stream.failures + 1;
  const delay = retryDelayMs(failures);
  const message = (error instanceof Error ? error.message : String(error)).slice(0, 500);
  let recorded: Recorded | null = null;

  if (failures === FAILING_AFTER && stream.status !== 'failing') {
    recorded = await run.deps.record(
      AuditLogStreamFailing,
      {
        target: { id: stream.streamId, name: stream.destinationType },
        metadata: { failures, error: message },
      },
      stream.tenantId,
    );
  }

  await run.deps.db.streamFailed({
    tenantId: stream.tenantId,
    streamId: stream.streamId,
    from: stream.cursor,
    error: message,
    nextAttemptAt: new Date(Date.parse(run.now) + delay).toISOString(),
    recorded,
  });
  run.report.failed += 1;
  run.report.errors.push(
    new Error(`Stream ${stream.streamId} of ${stream.tenantId} failed: ${message}`),
  );
}

async function deliverStream(run: Run, stream: Stream): Promise<void> {
  const page = await pageOf(run, {
    tenantId: stream.tenantId,
    filter: stream.filter ?? {},
    cursor: stream.cursor,
  });

  if (page === null) return;

  const moved = { tenantId: stream.tenantId, streamId: stream.streamId, from: stream.cursor };

  if (page.rows.length === 0) {
    await run.deps.db.streamDelivered({ ...moved, to: page.to, sent: false });

    return;
  }

  const first = page.rows[0]!.seal!.sequence;
  const last = page.rows.at(-1)!.seal!.sequence;

  try {
    const destination = await destinationOf(run.keyStore, stream, run.deps);
    const entries = await viewsOf(run, page.rows, readOf(stream.tenantId, stream.pii));
    const [checkpoint] = await run.deps.db.checkpoints(stream.tenantId, {
      fromSequence: last,
      toSequence: last,
      limit: 1,
    });

    await destination.send({
      tenantId: stream.tenantId,
      streamId: stream.streamId,
      entries,
      fromSequence: first,
      toSequence: last,
      checkpoint: checkpoint ?? null,
    });
  } catch (error) {
    await streamFailed(run, stream, error);

    return;
  }

  // A crash before this line sends the batch again next time: delivery is at least once.
  await run.deps.db.streamDelivered({ ...moved, to: page.to, sent: true });
  run.report.sent += 1;
  run.report.more ||= page.full;
}

/**
 * The tenant id under which a rule's own row says it has run before. Real tenant ids are never
 * empty, and `tenants()` lists only tenants with a chain, so this row never runs as a tenant.
 */
const RULE_SEEN = '';

async function runRule(run: Run, rule: CompiledRule, tenantId: string): Promise<void> {
  const { db } = run.deps;
  const state = await db.alertState(tenantId, rule.rule.id);

  if (state === null) {
    // A new rule alerts on what is sealed from now on, not on the past. A tenant that is new to
    // a rule that already ran starts from its first entry, so none of its entries is missed.
    await db.setAlertState({
      tenantId,
      ruleId: rule.rule.id,
      cursor: rule.isNew ? ((await db.head(tenantId))?.sequence ?? 0) : 0,
      lastFiredAt: null,
    });

    return;
  }

  const filter = await resolveEmails(db, run.keyStore, { tenantId, filter: rule.filter });
  const page = await pageOf(run, { tenantId, filter, cursor: state.cursor });

  if (page === null) return;

  const views = await viewsOf(run, page.rows, readOf(tenantId, 'mask'));
  const matches = views.filter((view) => matchesRule(run, rule, view));
  const quiet =
    state.lastFiredAt !== null && Date.parse(run.now) - Date.parse(state.lastFiredAt) < rule.ms;
  let lastFiredAt = state.lastFiredAt;

  if (matches.length > 0 && !quiet) {
    // A failed send throws: the state stays, and the next run tries again.
    await rule.rule.destination.send({
      tenantId,
      streamId: `alert:${rule.rule.id}`,
      entries: matches,
      fromSequence: matches[0]!.seal!.sequence,
      toSequence: matches.at(-1)!.seal!.sequence,
      checkpoint: null,
    });
    lastFiredAt = run.now;
    run.report.alerts += 1;
  }

  await db.setAlertState({ tenantId, ruleId: rule.rule.id, cursor: page.to, lastFiredAt });
  run.report.more ||= page.full;
}

/** A `when` that throws counts as no match, so one bad entry never stops the rule. */
function matchesRule(run: Run, rule: CompiledRule, view: AuditEntryView): boolean {
  if (rule.rule.when === undefined) return true;

  try {
    return rule.rule.when(view);
  } catch (error) {
    run.report.errors.push(
      new Error(`Alert ${rule.rule.id}: when() threw on entry ${view.id}`, { cause: error }),
    );

    return false;
  }
}

interface CompiledRule {
  rule: AlertRule;
  filter: FilterAst;
  ms: number;
  /** No run has finished with this rule yet. */
  isNew: boolean;
}

async function runAlerts(run: Run): Promise<void> {
  const { db } = run.deps;
  const rules: CompiledRule[] = await Promise.all(
    run.deps.alerts.map(async (rule) => ({
      rule,
      filter: normalizeFilter(rule.filter),
      ms: throttleMs(rule),
      isNew: (await db.alertState(RULE_SEEN, rule.id)) === null,
    })),
  );

  await eachTenant(run, rules);

  // Marked only once every tenant has its starting point: a run cut short starts again as new.
  for (const rule of rules.filter((compiled) => compiled.isNew)) {
    await db.setAlertState({
      tenantId: RULE_SEEN,
      ruleId: rule.rule.id,
      cursor: 0,
      lastFiredAt: null,
    });
  }
}

function alertFailuresOf(db: object): Map<string, { count: number; retryAt: number }> {
  let failures = alertFailures.get(db);

  if (failures === undefined) {
    failures = new Map();
    alertFailures.set(db, failures);
  }

  return failures;
}

async function eachTenant(run: Run, rules: CompiledRule[]): Promise<void> {
  let after: string | null = null;

  for (;;) {
    const tenants: string[] = await run.deps.db.tenants({ after, limit: TENANTS_PAGE });

    for (const tenantId of tenants) {
      for (const rule of rules) {
        const key = `${tenantId}\n${rule.rule.id}`;
        const failures = alertFailuresOf(run.deps.db);

        if ((failures.get(key)?.retryAt ?? 0) > Date.parse(run.now)) continue;

        try {
          await runRule(run, rule, tenantId);
          failures.delete(key);
        } catch (error) {
          const count = (failures.get(key)?.count ?? 0) + 1;

          failures.set(key, { count, retryAt: Date.parse(run.now) + retryDelayMs(count) });
          run.report.errors.push(
            new Error(`Alert ${rule.rule.id} for ${tenantId} failed`, { cause: error }),
          );
        }
      }
    }

    if (tenants.length < TENANTS_PAGE) return;

    after = tenants.at(-1)!;
  }
}

/**
 * One delivery run: ended coalescing windows get their summary entries, each due stream sends
 * its next batch, then each alert rule looks at what was sealed since its last run. For cron
 * jobs and serverless; `startDelivery()` loops it.
 */
export async function deliver(
  deps: DeliveryDeps,
  options: DeliverOptions = {},
): Promise<DeliveryRun> {
  checkRunLimit(options.limit);

  const run: Run = {
    deps,
    keyStore: await deps.keyStore(),
    limit: options.limit ?? DEFAULT_BATCH,
    now: await deps.db.now(),
    report: { sent: 0, failed: 0, alerts: 0, more: false, errors: [] },
  };

  try {
    await deps.closeCoalesceWindows();
  } catch (error) {
    run.report.errors.push(new Error('Closing coalescing windows failed', { cause: error }));
  }

  const claimed = await deps.db.claimStreams({
    now: run.now,
    until: new Date(Date.parse(run.now) + CLAIM_MS).toISOString(),
    limit: STREAMS_PER_RUN,
  });

  // A few at a time: one destination that hangs must not keep the other tenants waiting.
  const queue = [...claimed];

  await Promise.all(
    Array.from({ length: Math.min(STREAM_CONCURRENCY, queue.length) }, async () => {
      for (let stream = queue.shift(); stream !== undefined; stream = queue.shift()) {
        try {
          await deliverStream(run, stream);
        } catch (error) {
          run.report.errors.push(
            new Error(`Stream ${stream.streamId} of ${stream.tenantId} failed`, { cause: error }),
          );
        }
      }
    }),
  );

  if (deps.alerts.length > 0) await runAlerts(run);

  return run.report;
}
