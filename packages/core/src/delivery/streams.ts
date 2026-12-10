import { decryptValue, encryptValue, isEncryptedValue } from '~/crypto.ts';
import { AuditConfigError, AuditValidationError } from '~/errors.ts';
import { formatFilter, normalizeFilter, resolveEmails } from '~/query/index.ts';
import { ulid } from '~/ulid.ts';
import type { DatabaseAdapter, KeyStore, Recorded, Stream, StreamChange } from '~/adapter.ts';
import type { Json } from '~/canonicalize.ts';
import type { AuditContext, AuditEvent } from '~/events/index.ts';
import type { FilterAst, FilterInput } from '~/query/index.ts';
import type { AuditEntryView } from '~/query/view.ts';
import type { StreamTestResult } from '~/source.ts';
import { destinationFromSpec, destinationUrls } from './destinations/registry.ts';
import {
  AuditLogStreamCreated,
  AuditLogStreamDeleted,
  AuditLogStreamTested,
  AuditLogStreamUpdated,
} from './events.ts';
import { checkedFetch, checkStreamUrl } from './hosts.ts';
import type { StreamsOptions } from './hosts.ts';
import type { DeliveryBatch, Destination, DestinationSpec, StorableDestination } from './types.ts';

export interface StreamDeps {
  db: DatabaseAdapter<unknown>;
  keyStore(): Promise<KeyStore<unknown>>;
  defaultTenant: string | undefined;
  context(): AuditContext | undefined;
  record(event: AuditEvent, input: Record<string, unknown>, tenantId: string): Promise<Recorded>;
  /** Writes an entry on its own, for an action that changes nothing in the database. */
  log(event: AuditEvent, input: Record<string, unknown>, tenantId: string): Promise<void>;
  destinations: DestinationTypes;
  streams: StreamsOptions;
}

export interface CreateStreamOptions {
  tenantId?: string;
  /** Defaults to a new `stream_…` id. */
  streamId?: string;
  /** A built-in destination, such as `webhook(…)`: its settings are stored encrypted. */
  destination: StorableDestination;
  /** Which entries it receives. Defaults to every entry. */
  filter?: FilterInput | FilterAst | string;
  /** `mask` (the default): personal data stays hidden. `decrypt`: it is sent in clear. */
  pii?: 'mask' | 'decrypt';
  /** `now` (the default): entries sealed from now on. `start`: every entry, from the first. */
  from?: 'now' | 'start';
}

export interface UpdateStreamOptions {
  tenantId?: string;
  streamId: string;
  destination?: StorableDestination;
  filter?: FilterInput | FilterAst | string | null;
  pii?: 'mask' | 'decrypt';
}

export interface StreamRef {
  tenantId?: string;
  streamId: string;
}

export interface ListStreamsOptions {
  tenantId?: string;
}

/** What a stream change's entry says about the stream. */
interface StreamDescription {
  destinationType: string;
  filter: FilterAst | null;
  pii: string;
}

interface StreamUpdate {
  change: StreamChange;
  metadata: Record<string, unknown>;
}

export interface ReplayOptions extends StreamRef {
  /** Every matching entry from this sequence on is sent again. */
  fromSequence: number;
}

/** A stream as `list()` shows it: never its destination's settings, which hold credentials. */
export interface StreamView {
  tenantId: string;
  streamId: string;
  destinationType: string;
  /** The filter as text, or `null` for every entry. */
  filter: string | null;
  pii: 'mask' | 'decrypt';
  cursor: number;
  status: Stream['status'];
  failures: number;
  lastError: string | null;
  lastDeliveredAt: string | null;
  nextAttemptAt: string | null;
  createdAt: string;
}

function tenantOf(deps: StreamDeps, tenantId: string | undefined): string {
  const tenant = tenantId ?? deps.context()?.tenantId ?? deps.defaultTenant;

  if (tenant === undefined) {
    throw new AuditValidationError('Pass tenantId, or call this inside a context with a tenant');
  }

  return tenant;
}

function viewOf(stream: Stream): StreamView {
  const { config: _config, filter, ...rest } = stream;

  return { ...rest, filter: filter === null ? null : formatFilter(filter) };
}

/** The stream's settings, encrypted with the tenant's `config` key, bound to the stream. */
async function sealConfig(
  deps: StreamDeps,
  stream: Pick<Stream, 'tenantId' | 'streamId'>,
  spec: DestinationSpec,
): Promise<string> {
  const keys = await (
    await deps.keyStore()
  ).keysFor(null, stream.tenantId, {
    subjects: [],
    tenant: ['config'],
    entry: false,
  });
  const envelope = await encryptValue(keys.tenant.get('config')!, spec as unknown as Json, {
    tenantId: stream.tenantId,
    eventId: stream.streamId,
    path: '/config',
  });

  return JSON.stringify(envelope);
}

/** Destination types of the app's own, by type: each builds one from its stored settings. */
export type DestinationTypes = Readonly<
  Record<string, (config: Record<string, unknown>) => Destination>
>;

/** Refuses a built-in destination whose URL is local or private, unless the app allows it. */
async function checkHosts(deps: StreamDeps, spec: DestinationSpec): Promise<void> {
  if (Object.hasOwn(deps.destinations, spec.type)) return;

  for (const url of destinationUrls(spec)) await checkStreamUrl(deps.streams, new URL(url));
}

/**
 * Builds the stream's destination again from its encrypted settings. A built-in one checks
 * each URL as it sends, so a stream saved before the rules changed is checked too.
 */
export async function destinationOf(
  keyStore: KeyStore<unknown>,
  stream: Stream,
  rules: Pick<StreamDeps, 'destinations' | 'streams'>,
): Promise<Destination> {
  const envelope = JSON.parse(stream.config) as Json;

  if (!isEncryptedValue(envelope)) {
    throw new AuditConfigError(`Stream ${stream.streamId}: its settings are not encrypted`);
  }

  const key = await keyStore.getKey(stream.tenantId, envelope.$enc.kid);

  if (key === null) {
    throw new AuditConfigError(`Stream ${stream.streamId}: the key of its settings is gone`);
  }

  const spec = await decryptValue(key, envelope, {
    tenantId: stream.tenantId,
    eventId: stream.streamId,
    path: '/config',
  });

  const { type, config } = spec as unknown as DestinationSpec;
  const own = Object.hasOwn(rules.destinations, type) ? rules.destinations[type] : undefined;

  if (own !== undefined) return own(config);

  return destinationFromSpec({ type, config: { ...config, fetch: checkedFetch(rules.streams) } });
}

async function resolvedFilter(
  deps: StreamDeps,
  tenantId: string,
  filter: FilterInput | FilterAst | string,
): Promise<FilterAst> {
  return resolveEmails(deps.db, await deps.keyStore(), {
    tenantId,
    filter: normalizeFilter(filter),
  });
}

function checkPii(pii: unknown): 'mask' | 'decrypt' {
  if (pii !== 'mask' && pii !== 'decrypt') {
    throw new AuditValidationError('pii must be mask or decrypt');
  }

  return pii;
}

/** What a stream change's entry says, without the destination's settings. */
function described(stream: StreamDescription) {
  return {
    destinationType: stream.destinationType,
    filter: stream.filter === null ? null : formatFilter(stream.filter),
    pii: stream.pii,
  };
}

export async function createStream(
  deps: StreamDeps,
  options: CreateStreamOptions,
): Promise<StreamView> {
  const tenantId = tenantOf(deps, options.tenantId);
  const streamId = options.streamId ?? `stream_${ulid()}`;
  const { spec } = options.destination;

  await checkHosts(deps, spec);

  const filter =
    options.filter === undefined ? null : await resolvedFilter(deps, tenantId, options.filter);
  const pii = checkPii(options.pii ?? 'mask');

  const from = options.from ?? 'now';

  if (from !== 'now' && from !== 'start') {
    throw new AuditValidationError('from must be now or start');
  }

  const cursor = from === 'start' ? 0 : ((await deps.db.head(tenantId))?.sequence ?? 0);
  const stream = { tenantId, streamId, destinationType: spec.type, filter, pii };
  const recorded = await deps.record(
    AuditLogStreamCreated,
    { target: { id: streamId, name: spec.type }, metadata: { ...described(stream), from } },
    tenantId,
  );

  return viewOf(
    await deps.db.createStream({
      ...recorded,
      stream: { ...stream, cursor, config: await sealConfig(deps, stream, spec) },
    }),
  );
}

async function change(deps: StreamDeps, ref: StreamRef, update: StreamUpdate): Promise<StreamView> {
  const tenantId = tenantOf(deps, ref.tenantId);
  const recorded = await deps.record(
    AuditLogStreamUpdated,
    { target: { id: ref.streamId }, metadata: update.metadata },
    tenantId,
  );
  const stream = await deps.db.updateStream({
    ...recorded,
    tenantId,
    streamId: ref.streamId,
    change: update.change,
  });

  if (stream === null) throw new AuditValidationError(`No stream ${ref.streamId} in ${tenantId}`);

  return viewOf(stream);
}

export async function updateStream(
  deps: StreamDeps,
  options: UpdateStreamOptions,
): Promise<StreamView> {
  const tenantId = tenantOf(deps, options.tenantId);
  const update: StreamChange = {};
  const metadata: Record<string, unknown> = { change: 'settings' };

  if (options.destination !== undefined) {
    const { spec } = options.destination;

    await checkHosts(deps, spec);
    update.destinationType = spec.type;
    update.config = await sealConfig(deps, { tenantId, streamId: options.streamId }, spec);
    metadata.destinationType = spec.type;
  }

  if (options.filter !== undefined) {
    update.filter =
      options.filter === null ? null : await resolvedFilter(deps, tenantId, options.filter);
    metadata.filter = update.filter === null ? null : formatFilter(update.filter);
  }

  if (options.pii !== undefined) {
    update.pii = checkPii(options.pii);
    metadata.pii = update.pii;
  }

  return change(deps, { tenantId, streamId: options.streamId }, { change: update, metadata });
}

export function pauseStream(deps: StreamDeps, ref: StreamRef): Promise<StreamView> {
  return change(deps, ref, { change: { status: 'paused' }, metadata: { change: 'paused' } });
}

/** Resumes a paused stream, or a failing one at once instead of after its backoff. */
export function resumeStream(deps: StreamDeps, ref: StreamRef): Promise<StreamView> {
  return change(deps, ref, { change: { status: 'active' }, metadata: { change: 'resumed' } });
}

/** Sends every matching entry from `fromSequence` on again, such as after a SIEM outage. */
export function replayStream(deps: StreamDeps, options: ReplayOptions): Promise<StreamView> {
  if (!Number.isSafeInteger(options.fromSequence) || options.fromSequence < 1) {
    throw new AuditValidationError('fromSequence must be a whole number of 1 or more');
  }

  return change(deps, options, {
    change: { cursor: options.fromSequence - 1 },
    metadata: { change: 'replayed', fromSequence: options.fromSequence },
  });
}

export async function deleteStream(deps: StreamDeps, ref: StreamRef): Promise<void> {
  const tenantId = tenantOf(deps, ref.tenantId);
  const recorded = await deps.record(
    AuditLogStreamDeleted,
    { target: { id: ref.streamId }, metadata: {} },
    tenantId,
  );

  if (!(await deps.db.deleteStream({ ...recorded, tenantId, streamId: ref.streamId }))) {
    throw new AuditValidationError(`No stream ${ref.streamId} in ${tenantId}`);
  }
}

/**
 * Sends one made-up entry through the stream's destination, so a person can check its
 * settings. The entry is not from the log and is not stored, so nothing real leaves; the
 * receiver sees `audit_log.stream_tested` with sequence 0. A failed send is the answer, not
 * an error.
 */
export async function testStream(deps: StreamDeps, ref: StreamRef): Promise<StreamTestResult> {
  const tenantId = tenantOf(deps, ref.tenantId);
  const stream = (await deps.db.streams(tenantId)).find(
    (candidate) => candidate.streamId === ref.streamId,
  );

  if (stream === undefined) {
    throw new AuditValidationError(`No stream ${ref.streamId} in ${tenantId}`);
  }

  let result: StreamTestResult;

  try {
    const destination = await destinationOf(await deps.keyStore(), stream, deps);

    await destination.send(sampleBatch(stream, await deps.db.now()));
    result = { ok: true };
  } catch (error) {
    result = { ok: false, error: error instanceof Error ? error.message : String(error) };
  }

  await deps.log(
    AuditLogStreamTested,
    {
      target: { id: stream.streamId, name: stream.destinationType },
      metadata: { ok: result.ok, ...(result.error === undefined ? {} : { error: result.error }) },
    },
    tenantId,
  );

  return result;
}

function sampleBatch(stream: Stream, now: string): DeliveryBatch {
  const entry: AuditEntryView = {
    id: ulid(),
    tenantId: stream.tenantId,
    action: AuditLogStreamTested.action,
    eventVersion: 1,
    source: 'internal',
    actor: { type: 'system', name: 'auditeur' },
    target: { type: 'audit_stream', id: stream.streamId, name: stream.destinationType },
    affectedUser: null,
    outcome: 'allowed',
    denialReason: null,
    changes: null,
    metadata: { test: true },
    origin: null,
    requestId: null,
    causedBy: null,
    batchId: null,
    idempotencyKey: null,
    tier: null,
    occurredAt: now,
    recordedAt: now,
    seal: null,
    description: [{ kind: 'text', text: 'A test entry from Auditeur: this stream can deliver' }],
    label: 'Stream tested',
  };

  return {
    tenantId: stream.tenantId,
    streamId: stream.streamId,
    entries: [entry],
    fromSequence: 0,
    toSequence: 0,
    checkpoint: null,
  };
}

export async function listStreams(
  deps: StreamDeps,
  options: ListStreamsOptions = {},
): Promise<StreamView[]> {
  return (await deps.db.streams(tenantOf(deps, options.tenantId))).map(viewOf);
}
