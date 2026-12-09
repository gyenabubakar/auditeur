import { canonicalize } from './canonicalize.ts';
import {
  AuditLogEvidenceGenerated,
  checkPacks,
  collectEvidence,
  COMPLIANCE_EVENTS,
  coverage,
  evidenceFiles,
} from './compliance/index.ts';
import { currentStore, newStore, runInContext } from './context.ts';
import { decryptValue, encryptValue, hmacHex, importKek } from './crypto.ts';
import { decodeEntry } from './decode.ts';
import {
  AuditLogCoalesced,
  checkAlerts,
  createStream,
  deleteStream,
  deliver,
  DELIVERY_EVENTS,
  forward,
  listStreams,
  pauseStream,
  replayStream,
  resumeStream,
  startLoop,
  testStream,
  updateStream,
} from './delivery/index.ts';
import { AuditAdapterError, AuditConfigError, AuditError, AuditValidationError } from './errors.ts';
import { bindEvent } from './events/index.ts';
import {
  checkpointTenant,
  checkSigningOptions,
  DEFAULT_CHECKPOINTS,
  exportBundle,
  keyringOf,
  publishToAnchors,
  verifyChain,
} from './integrity/index.ts';
import { certifyErasures } from './integrity/records.ts';
import {
  checkRetention,
  cleanUpPurges,
  erase,
  erasureCertificate,
  exportForSubject,
  LIFECYCLE_EVENTS,
  listHolds,
  placeHold,
  purge,
  redact,
  releaseHold,
  retentionReport,
} from './lifecycle/index.ts';
import { build, prepare } from './pipeline/index.ts';
import { unmarkedFields } from './pipeline/unmarked.ts';
import {
  AuditLogExported,
  AuditLogViewed,
  exportLines,
  INTERNAL_EVENTS,
  loggedFilter,
  normalizeFilter,
  prepareRead,
  readerName,
  readPage,
  toStream,
} from './query/index.ts';
import { sha256Hex } from './seal-hash.ts';
import { ulid } from './ulid.ts';
import type {
  AdapterCapabilities,
  CoalesceWindow,
  DatabaseAdapter,
  ErasureCertificate,
  ErasureReceipt,
  Hold,
  InsertResult,
  KeyStore,
  Recorded,
  SealResult,
  StreamLag,
} from './adapter.ts';
import type { Json, JsonObject } from './canonicalize.ts';
import type {
  CompliancePack,
  Coverage,
  CoverageOptions,
  Evidence,
  EvidenceFile,
  EvidenceOptions,
  EvidenceRun,
  PackCheck,
  PackProblem,
} from './compliance/index.ts';
import type { ContextStore } from './context.ts';
import type {
  AlertRule,
  CreateStreamOptions,
  DeliverOptions,
  DeliveryRun,
  DestinationTypes,
  ForwardRun,
  ListStreamsOptions,
  LoopOptions,
  ReplayOptions,
  StreamDeps,
  StreamRef,
  StreamView,
  UpdateStreamOptions,
} from './delivery/index.ts';
import type {
  AuditContext,
  AuditEvent,
  DenyInput,
  EventDef,
  EventHandle,
  EventRunner,
  LogInput,
  StagedEntry,
  StageInput,
} from './events/index.ts';
import type {
  Anchor,
  CheckpointPolicy,
  ExportBundleOptions,
  Jwks,
  Keyring,
  SigningOptions,
  VerifyOptions,
  VerifyReport,
} from './integrity/index.ts';
import type {
  CertificateOptions,
  CleanUpOptions,
  EraseOptions,
  HoldOptions,
  HoldsOptions,
  LifecycleDeps,
  PurgeOptions,
  PurgeReport,
  RedactOptions,
  RedactReceipt,
  ReleaseOptions,
  RetentionOptions,
  RetentionReport,
  SubjectExportOptions,
} from './lifecycle/index.ts';
import type { Built, Prepared, PrepareRequest, Resolvers } from './pipeline/index.ts';
import type {
  Authorize,
  ExportOptions,
  PreparedRead,
  QueryOptions,
  QueryPage,
  ReadDeps,
} from './query/index.ts';
import type { StreamTestResult } from './source.ts';
import type { AuditEntry } from './types.ts';

export interface KekOptions {
  /** 32 random bytes in base64url. Generate one with `generateKek()`. */
  kek: string;
  /** Names the KEK, so it can be rotated later. Defaults to `kek_1`. */
  kekId?: string;
}

export interface DevOptions {
  /**
   * Tables whose changes must come with an audit entry in the same transaction. A
   * transaction that changes one and commits with no entry warns, or throws, naming the table.
   * Needs an adapter that can see the app's queries, such as `@auditeur/postgres`.
   */
  auditedTables?: readonly string[];
  /** What a change with no entry does. Defaults to `warn`. */
  onMissing?: 'warn' | 'throw';
}

export interface AuditeurOptions<Tx> extends Resolvers {
  database: DatabaseAdapter<Tx>;
  /** Every event this instance writes (ADR 002). */
  events: readonly EventHandle[];
  /** The KEK, for a key store in the same database, or a key store of your own. */
  keys: KekOptions | KeyStore<Tx>;
  tenant?: TenantOptions;
  /**
   * `deferred` (the default): entries are sealed after they commit, by `seal()` or
   * `startSealer()`. `inline`: each write seals its entries before its transaction commits.
   * No unsealed window, but writes for one tenant run one at a time (ADR 009).
   */
  sealing?: SealingMode;
  /**
   * Signs checkpoints of each tenant's chain, so a rewritten chain needs the private key, not
   * just database access. Without it, the log is unsigned and `health()` says so.
   */
  signing?: SigningOptions;
  /** When the sealer signs a checkpoint. Defaults to every 1000 entries or 5 minutes. */
  checkpoints?: Partial<CheckpointPolicy>;
  /**
   * Places outside the database that keep a copy of every checkpoint, so even whoever holds
   * the database and the signing key cannot rewrite what was already sent out.
   */
  anchors?: readonly Anchor[];
  /**
   * Who may read the log, and what they see decrypted. Runs inside every `query()` and
   * `export()`. Without it, every read is allowed: personal data decrypted, `sensitive()`
   * values masked, and only the reader's own tenant.
   */
  authorize?: Authorize;
  /**
   * How long each tier keeps its entries; `purge()` deletes what is past it. Without it,
   * nothing is ever deleted, and the instance warns once: a period nobody chose is hard to
   * defend.
   */
  retention?: RetentionOptions;
  /**
   * Development checks, such as a warning when a field that looks like an email, an IP or a
   * token is stored with no privacy marker. Off unless you pass `true` or an object; nothing
   * reads NODE_ENV. Never on in production.
   */
  dev?: boolean | DevOptions;
  /**
   * Rules that send matching entries somewhere as they are sealed, run by `deliver()`. In code,
   * not the database: what is alerted on should go through review.
   */
  alerts?: readonly AlertRule[];
  /**
   * Compliance packs, such as `soc2` from `auditeur/packs/soc2`: which events and questions
   * are evidence for each control. Checked at startup: every event they name must be
   * registered, and every alert they name configured. Used by `evidence()` and `coverage()`.
   */
  packs?: readonly CompliancePack[];
  /**
   * Destination types of your own, for streams: a stream stores `{ type, config }`, and the
   * worker builds the destination again with `destinations[type](config)`. The built-in types
   * (`webhook`, `s3`, `datadog`, `splunk`, `otlp`) need nothing here.
   */
  destinations?: DestinationTypes;
  /**
   * Split storage, when the log must live in another database than the app's data: `database`
   * then only holds an outbox, written in the app's transaction, and `forward()` copies it to
   * `remote`, where entries are sealed, read and verified. Use it only when you must: it adds a
   * step and a delay.
   */
  storage?: { remote: DatabaseAdapter<unknown> };
}

export type SealingMode = 'deferred' | 'inline';

export interface SealRunOptions {
  /** The most entries to seal per tenant in this run. Defaults to 1000. */
  limit?: number;
  /** Seal this tenant only. By default, every tenant with unsealed entries. */
  tenantId?: string;
}

export interface SealRun {
  sealed: number;
  /** Tenants that had entries sealed. */
  tenants: number;
  /** `true` when entries may be left that this run's limits did not reach. */
  more: boolean;
  /** Checkpoints signed in this run: only an instance with `signing.current` signs. */
  checkpoints: number;
  /** Checkpoint copies sent to anchors in this run. */
  anchored: number;
  /** Erasure certificates signed in this run. */
  certificates: number;
  /** Anchors that failed. They never fail the run: the copies are retried on the next one. */
  anchorErrors: Error[];
}

export interface SealerOptions extends Omit<SealRunOptions, 'tenantId'> {
  /** How long to wait after a run that left nothing behind. Defaults to 1000 ms. */
  intervalMs?: number;
  /** Called when a run fails; the sealer keeps going. Defaults to `console.error`. */
  onError?: (error: unknown) => void;
}

export interface Sealer {
  /** Stops the loop and waits for the run in progress, if any. */
  stop(): Promise<void>;
}

export interface Health {
  sealing: SealingMode;
  /** Committed entries that are not sealed yet: they are not tamper-evident yet. */
  pending: number;
  /** How long the oldest unsealed entry has waited. Alert when it passes about 60 s. */
  oldestPendingMs: number | null;
  /** What is wrong with the database tables. Empty when they are fine. */
  problems: string[];
  /** `false` when this instance knows no signing key: checkpoints cannot be made or checked. */
  signed: boolean;
  /** How far each configured anchor is behind. */
  anchors: AnchorHealth[];
  /**
   * Streams that are behind, paused or failing, the furthest behind first (at most 100). A
   * stream that stays behind means the delivery worker is not running often enough.
   */
  streams: StreamLag[];
  /** What weakens the proof without being broken, such as having no anchor. */
  warnings: string[];
}

export interface AnchorHealth {
  name: string;
  /** Checkpoints not copied to this anchor yet. */
  behind: number;
  /** How long the oldest of them has waited. */
  oldestMs: number | null;
}

export interface TenantOptions {
  /** Used when neither the input nor the context names a tenant. */
  default?: string;
}

export interface LinkedInput<Tx> {
  tx: Tx;
  cause: StagedEntry;
  effects: StagedEntry[];
}

export interface BatchInput<Tx> {
  tx: Tx;
  entries: StagedEntry[];
}

/** The write methods, with a context bound in. */
export interface AuditWriter<Tx> {
  log<D extends EventDef>(event: AuditEvent<D>, input: LogInput<D, Tx>): Promise<AuditEntry>;
  deny<D extends EventDef>(event: AuditEvent<D>, input: DenyInput<D>): Promise<AuditEntry>;
  stage<D extends EventDef>(event: AuditEvent<D>, input: StageInput<D>): Promise<StagedEntry>;
  /** Writes a cause and its effects in one insert. Each effect's `causedBy` is the cause's id. */
  logLinked(input: LinkedInput<Tx>): Promise<AuditEntry[]>;
  /** Writes entries in one insert, all or none, with a shared `batchId`. */
  logBatch(input: BatchInput<Tx>): Promise<AuditEntry[]>;
  /** Whether this instance writes the event: it was in `events`, or is built in. */
  has(event: EventHandle): boolean;
}

/**
 * Reading the log. Each method takes its reader (for `authorize` and for the read's own log
 * entry) from the context when it is called, so an export streamed after a request handler
 * returns is still read as that request's actor.
 */
export interface AuditReader {
  /**
   * One page of a tenant's entries that match a filter, decrypted as `authorize` allows.
   * Logged as `audit_log.viewed`: once per reader and filter per 10 minutes.
   */
  query(options?: QueryOptions): Promise<QueryPage>;
  /** The matching entries as CSV or NDJSON, streamed. Logged as `audit_log.exported`. */
  export(options: ExportOptions): AsyncIterable<string>;
  /**
   * `export()` as UTF-8 bytes, for a `Response` body. It checks `authorize`, the tenant and the
   * filter before it resolves, so a refused export throws before any response is sent.
   * Cancelling the stream stops the read, which is still logged, with the entries read so far.
   */
  exportStream(options: ExportOptions): Promise<ReadableStream<Uint8Array>>;
}

export interface Auditeur<Tx> extends AuditWriter<Tx>, AuditReader {
  readonly database: DatabaseAdapter<Tx>;
  readonly context: {
    /** Runs `fn` with this context; calls inside it inherit the tenant, actor and so on. */
    run<R>(context: AuditContext, fn: () => R): R;
    get(): AuditContext | undefined;
  };
  /**
   * The write and read methods with a fixed context, for code where async context does not
   * carry over, such as a stream read after the handler returned.
   */
  bind(context: AuditContext): AuditWriter<Tx> & AuditReader;
  /** Seals unsealed entries once. Call it from a cron job when nothing can run in the background. */
  seal(options?: SealRunOptions): Promise<SealRun>;
  /** Seals in a loop, for long-running servers. */
  startSealer(options?: SealerOptions): Sealer;
  health(): Promise<Health>;
  /** Checks one tenant's chain, checkpoints and, with `anchors: true`, the anchors' copies. */
  verify(options: VerifyOptions): Promise<VerifyReport>;
  /** A range of the chain as NDJSON lines anyone can check with `verifyBundle()`. */
  exportBundle(options: ExportBundleOptions): AsyncIterable<string>;
  /** Every public signing key, as a JWKS document the app may publish. */
  publicKeys(): Promise<Jwks>;
  /** Places a legal hold: erase, redact and purge leave what it covers alone until released. */
  hold(options: HoldOptions): Promise<Hold>;
  release(options: ReleaseOptions): Promise<Hold>;
  holds(options?: HoldsOptions): Promise<Hold[]>;
  /** Makes a person's personal data unreadable in every entry, at once. */
  erase(options: EraseOptions): Promise<ErasureReceipt>;
  /** Makes one entry's `sensitive()` values unreadable. */
  redact(options: RedactOptions): Promise<RedactReceipt>;
  /** Deletes entries past their retention, with a signed record per tier. Run it as a job. */
  purge(options?: PurgeOptions): Promise<PurgeReport>;
  /**
   * Finishes the cleanup after purges run with `cleanUp: false`, or cut short. Returns how many
   * purges it finished.
   */
  cleanUpPurges(options?: CleanUpOptions): Promise<number>;
  /** The signed certificate of an erasure, or `null` until the sealer has signed it. */
  erasureCertificate(options: CertificateOptions): Promise<ErasureCertificate | null>;
  retentionReport(options?: { tenantId?: string }): Promise<RetentionReport>;
  /** Everything about one person, as JSON, for their access request. */
  exportForSubject(options: SubjectExportOptions): AsyncIterable<string>;
  /** A tenant's log streams: where its sealed entries are delivered. Each change is logged. */
  readonly streams: Streams;
  /**
   * One delivery run: each due stream sends its next batch, then the alert rules run. For cron
   * jobs and serverless; `startDelivery()` loops it.
   */
  deliver(options?: DeliverOptions): Promise<DeliveryRun>;
  startDelivery(options?: DeliverOptions & LoopOptions): Sealer;
  /** With split storage: copies the outbox to the remote store, once. */
  forward(options?: { limit?: number }): Promise<ForwardRun>;
  startForwarder(options?: { limit?: number } & LoopOptions): Sealer;
  /**
   * Evidence for one control of a pack over a period: each of its questions answered with an
   * exact count and the newest entries. Passes through `authorize` (operation `evidence`) and
   * is logged as `audit_log.evidence_generated`.
   */
  evidence(options: EvidenceOptions): Promise<Evidence>;
  /**
   * The same evidence as a folder for an auditor: a README, one CSV per question with every
   * entry, and a bundle to check them. Write each file where you like.
   */
  evidenceExport(options: EvidenceOptions): AsyncIterable<EvidenceFile>;
  /** How complete and how safe the setup is, for a person or for CI. */
  coverage(options?: CoverageOptions): Promise<Coverage>;
}

export interface Streams {
  create(options: CreateStreamOptions): Promise<StreamView>;
  update(options: UpdateStreamOptions): Promise<StreamView>;
  pause(options: StreamRef): Promise<StreamView>;
  resume(options: StreamRef): Promise<StreamView>;
  /** Sends every matching entry from `fromSequence` on again, such as after an outage. */
  replay(options: ReplayOptions): Promise<StreamView>;
  delete(options: StreamRef): Promise<void>;
  list(options?: ListStreamsOptions): Promise<StreamView[]>;
  /**
   * Sends the stream's destination one sample entry (action `audit_log.stream_tested`, not
   * from the log), to check its settings. Logged as `audit_log.stream_tested`.
   */
  test(options: StreamRef): Promise<StreamTestResult>;
}

const DEFAULT_SEAL_LIMIT = 1000;
const DEFAULT_SEAL_INTERVAL_MS = 1000;
const READ_LOG_WINDOW_MS = 10 * 60_000;
const STALE_WINDOW_MS = 10 * 60_000;
const NO_RETENTION =
  'No retention option, so no entry is ever deleted. Choose how long each tier keeps its entries.';

/** What an `audit_log.*` entry about a read holds. */
interface ReadRecord {
  metadata: JsonObject;
  idempotencyKey?: string;
}

interface EvidenceRecord {
  exported: boolean;
  complete: boolean;
}

/** How many of a tenant's newest entries `coverage({ tenantId })` reads. */
const COVERAGE_SAMPLE = 200;

/** Actions Auditeur writes itself, never from an app's call site. */
const BUILT_IN_ACTIONS: ReadonlySet<string> = new Set(
  [...INTERNAL_EVENTS, ...LIFECYCLE_EVENTS, ...DELIVERY_EVENTS, ...COMPLIANCE_EVENTS].map(
    (event) => event.action,
  ),
);

interface CoalesceRequest {
  tx: unknown;
  prepared: Prepared;
  store: KeyStore<unknown>;
}

interface Staged extends StagedEntry {
  readonly prepared: Prepared;
}

const STAGED = new WeakSet<StagedEntry>();

export function auditeur<Tx>(options: AuditeurOptions<Tx>): Auditeur<Tx> {
  return createInstance(options, false);
}

/**
 * Builds an instance. `replaceable` instances (from `createTestAudit`) take over their events,
 * so each test can use a fresh one.
 */
export function createInstance<Tx>(
  options: AuditeurOptions<Tx>,
  replaceable: boolean,
): Auditeur<Tx> {
  const { database } = options;
  checkRetention(options.retention, options.events);

  // Said once, by the sealer, which every setup runs: not by every short-lived instance.
  let retentionWarned = options.retention !== undefined || replaceable;

  const events = registerEvents([
    ...options.events,
    ...INTERNAL_EVENTS,
    ...LIFECYCLE_EVENTS,
    ...DELIVERY_EVENTS,
    ...COMPLIANCE_EVENTS,
  ]);
  const alerts = options.alerts ?? [];

  checkAlerts(alerts);
  const byAction = new Map([...events].map((event) => [event.action, event]));
  const packCheck: PackCheck = {
    packs: options.packs ?? [],
    events: byAction,
    alertIds: new Set(alerts.map((alert) => alert.id)),
    retention: options.retention,
  };

  reportPacks(packCheck);
  const capabilities = database.capabilities;
  const sealing = options.sealing ?? 'deferred';

  let keyStorePromise: Promise<KeyStore<unknown>> | undefined;

  let keyringPromise: Promise<Keyring> | undefined;
  const anchors = options.anchors ?? [];
  const policy: CheckpointPolicy = { ...DEFAULT_CHECKPOINTS, ...options.checkpoints };

  checkKeys(options);
  checkSealing(sealing, capabilities);
  checkSigningOptions(options.signing);
  checkIntegrityOptions(policy, anchors);

  function keyStore(): Promise<KeyStore<unknown>> {
    keyStorePromise ??= keyStoreOf(options);

    return keyStorePromise;
  }

  function keyring(): Promise<Keyring> {
    keyringPromise ??= keyringOf(options.signing);
    // A bad key fails every call the same way; nothing is cached on failure.
    keyringPromise.catch(() => {
      keyringPromise = undefined;
    });

    return keyringPromise;
  }

  // With split storage, `database` is only the outbox: everything else is the remote store.
  const remote = options.storage?.remote as DatabaseAdapter<unknown> | undefined;
  const db = remote ?? (database as DatabaseAdapter<unknown>);

  checkStorage(options, sealing);
  watchMutations(options);

  function checkEvent(event: EventHandle): void {
    if (!events.has(event)) {
      throw new AuditConfigError(`${event.action} is not in this instance's events`);
    }
  }

  const warned = new Set<string>();

  async function prepareFor(request: Omit<PrepareRequest, 'defaultTenant'>): Promise<Prepared> {
    checkEvent(request.event);

    const prepared = await prepare({ ...request, defaultTenant: options.tenant?.default });

    if (options.dev !== undefined && options.dev !== false) {
      for (const field of unmarkedFields(prepared)) {
        const warning = `auditeur: ${request.event.action}: ${field} and has no privacy marker, so it is stored in clear. Mark it pii(), sensitive() or secret().`;

        if (!warned.has(warning)) {
          warned.add(warning);
          console.warn(warning);
        }
      }
    }

    return prepared;
  }

  async function write(tx: unknown, prepared: Prepared[], links: Links): Promise<AuditEntry[]> {
    if (capabilities.maxBatch !== null && prepared.length > capabilities.maxBatch) {
      throw new AuditAdapterError(
        `This adapter takes at most ${capabilities.maxBatch} entries at once, not ${prepared.length}`,
      );
    }

    const store = await keyStore();
    const built: Built[] = [];
    // The keys are in the remote store, which knows nothing of the app's transaction.
    const keyTx = remote === undefined ? tx : null;

    for (const [index, item] of prepared.entries()) {
      const causedBy = index === 0 ? null : links.causedBy(built[0]!);

      built.push(
        await build({
          prepared: item,
          keyStore: store,
          tx: keyTx,
          resolvers: options,
          causedBy,
          batchId: links.batchId,
        }),
      );
    }

    if (prepared.length === 1 && (await heldBack({ tx, prepared: prepared[0]!, store }))) {
      // Counted, not written: the window's summary entry will hold it.
      return [{ ...built[0]!.entry, recordedAt: await db.now(), seal: null } as AuditEntry];
    }

    let results: InsertResult[];

    try {
      results =
        remote === undefined
          ? await database.insert(
              tx as Tx | null,
              built.map((item) => item.row),
              { seal: sealing === 'inline' },
            )
          : await database.insertIntake!(
              tx as Tx | null,
              built.map((item) => item.row),
            );
    } catch (error) {
      // The adapter's own errors, such as a config error about its tables, pass through.
      if (error instanceof AuditError) throw error;

      throw new AuditAdapterError(`The database adapter failed to insert: ${String(error)}`, {
        cause: error,
      });
    }

    return Promise.all(
      results.map((result, index) =>
        result.inserted
          ? {
              ...built[index]!.entry,
              occurredAt: built[index]!.entry.occurredAt ?? result.entry.recordedAt,
              recordedAt: result.entry.recordedAt,
              seal: result.entry.seal,
            }
          : decodeEntry(result.entry, store, { tx: keyTx }),
      ),
    );
  }

  /**
   * For a coalescing event: counts the entry in its key's window, and says whether the window
   * is past its limit, so the entry is held back. Counted in the write's transaction, except
   * with split storage, where the counter is in the remote store.
   */
  async function heldBack(request: CoalesceRequest): Promise<boolean> {
    const p = request.prepared;
    const coalesce = p.event.options.coalesce;

    if (coalesce === null) return false;

    // A value that is not there, such as `e.affectedUser?.id`, counts as null.
    const keyValues = coalesce
      .key({
        actor: p.actor,
        affectedUser: p.affectedUser,
        target: p.target,
        origin: p.origin,
        requestId: p.requestId,
        metadata: p.metadata,
      })
      .map((value) => (value === undefined ? null : value)) as unknown as Json;
    const keyJson = canonicalize(keyValues);
    const keyTx = remote === undefined ? request.tx : null;
    const keys = await request.store.keysFor(keyTx, p.tenantId, {
      subjects: [],
      tenant: ['secret-hmac', 'config'],
      entry: false,
    });
    const keyHash = await hmacHex(keys.tenant.get('secret-hmac')!, keyJson);

    const start = Math.floor(Date.now() / coalesce.windowMs) * coalesce.windowMs;
    // The key can hold an IP or an id: the window row keeps it encrypted until the summary.
    const sealedKey = await encryptValue(keys.tenant.get('config')!, keyValues, {
      tenantId: p.tenantId,
      eventId: keyHash,
      path: '/coalesce',
    });
    const count = await db.coalesce(keyTx, {
      tenantId: p.tenantId,
      action: p.event.action,
      keyHash,
      key: JSON.stringify(sealedKey),
      windowStart: new Date(start).toISOString(),
      windowEnd: new Date(start + coalesce.windowMs).toISOString(),
    });

    return count > coalesce.after;
  }

  function txOf(tx: unknown, written: readonly EventHandle[]): unknown {
    const needsTx =
      capabilities.transactions === 'interactive' &&
      written.some((event) => !event.options.standalone);

    if ((tx === null || tx === undefined) && needsTx) {
      throw new AuditValidationError(
        `${written[0]!.action}: log() needs tx, the transaction of the change it records. ` +
          'Use deny() for denials, or define the event with standalone: true.',
      );
    }

    return tx ?? null;
  }

  function writer(bound: AuditContext | null): AuditWriter<Tx> {
    function store(): ContextStore {
      const current = currentStore();

      return bound === null ? (current ?? newStore({})) : newStore(bound, current);
    }

    return {
      has: (event) => events.has(event),
      async log(event, input) {
        const prepared = await prepareFor({ event, input, mode: 'log', store: store() });
        const tx = (input as { tx?: unknown }).tx;
        const [entry] = await write(txOf(tx, [event]), [prepared], NO_LINKS);

        return entry!;
      },

      async deny(event, input) {
        const prepared = await prepareFor({ event, input, mode: 'deny', store: store() });
        // A denial commits on its own: the business transaction usually rolls back.
        const [entry] = await write(null, [prepared], NO_LINKS);

        return entry!;
      },

      async stage(event, input) {
        const prepared = await prepareFor({ event, input, mode: 'stage', store: store() });
        const staged: Staged = { event: event, input: input as Record<string, unknown>, prepared };

        STAGED.add(staged);

        return staged;
      },

      async logLinked(input) {
        const prepared = [input.cause, ...input.effects].map(stagedOf);
        const tx = txOf(
          input.tx,
          prepared.map((item) => item.event),
        );

        return write(tx, prepared, { batchId: null, causedBy: (cause) => cause.row.id });
      },

      async logBatch(input) {
        const prepared = input.entries.map(stagedOf);

        if (prepared.length === 0) return [];

        const tx = txOf(
          input.tx,
          prepared.map((item) => item.event),
        );

        return write(tx, prepared, { batchId: ulid(), causedBy: () => null });
      },
    };
  }

  function stagedOf(entry: StagedEntry): Prepared {
    if (!STAGED.has(entry)) throw new AuditValidationError('Pass entries returned by stage()');

    checkEvent(entry.event);

    return (entry as Staged).prepared;
  }

  /**
   * Writes one `audit_log.coalesced` entry per ended window that held entries back, with the
   * exact count, and removes the window. Run by `deliver()`, in the app: it needs the events'
   * options and the keys, which a standalone sealer does not have.
   */
  async function closeCoalesceWindows(limit: number): Promise<void> {
    const ended = await db.closedCoalesceWindows({ before: await db.now(), limit });

    for (const window of ended) {
      const after = byAction.get(window.action)?.options.coalesce?.after ?? 0;
      const summary = window.count <= after ? null : await coalescedSummary(window, after);

      await db.closeCoalesceWindow({ window, recorded: summary });
    }
  }

  async function coalescedSummary(window: CoalesceWindow, after: number): Promise<Recorded> {
    const keys = await (
      await keyStore()
    ).keysFor(null, window.tenantId, {
      subjects: [],
      tenant: ['config'],
      entry: false,
    });
    const key = await decryptValue(keys.tenant.get('config')!, JSON.parse(window.key), {
      tenantId: window.tenantId,
      eventId: window.keyHash,
      path: '/coalesce',
    });

    return recorded(
      AuditLogCoalesced,
      {
        metadata: {
          action: window.action,
          count: window.count,
          written: after,
          heldBack: window.count - after,
          firstAt: window.firstAt,
          lastAt: window.lastAt,
          windowStart: window.windowStart,
          windowEnd: window.windowEnd,
          keyHash: window.keyHash,
          key,
        },
      },
      window.tenantId,
    );
  }

  async function seal(runOptions: SealRunOptions = {}): Promise<SealRun> {
    if (!retentionWarned) {
      retentionWarned = true;
      console.warn(`auditeur: ${NO_RETENTION}`);
    }

    const limit = runOptions.limit ?? DEFAULT_SEAL_LIMIT;
    const tenants =
      runOptions.tenantId === undefined
        ? await db.pendingTenants({ limit })
        : [runOptions.tenantId];
    const run: SealRun = {
      sealed: 0,
      tenants: 0,
      more: tenants.length === limit,
      checkpoints: 0,
      anchored: 0,
      anchorErrors: [],
      certificates: 0,
    };

    const failures: unknown[] = [];

    // One tenant that cannot be sealed must not hold up the others: it is the longest
    // waiting, so it would come first in every run.
    for (const tenantId of tenants) {
      let result: SealResult;

      try {
        result = await db.seal(tenantId, { limit });
      } catch (error) {
        failures.push(new AuditAdapterError(`Sealing ${tenantId} failed`, { cause: error }));
        continue;
      }

      run.sealed += result.sealed;

      if (result.sealed > 0) run.tenants += 1;

      if (result.sealed === limit) run.more = true;
    }

    const { signer } = await keyring();

    if (signer !== null) {
      const due =
        runOptions.tenantId === undefined
          ? await db.checkpointsDue({ ...policy, limit })
          : [runOptions.tenantId];

      for (const tenantId of due) {
        try {
          if ((await checkpointTenant(db, tenantId, { key: signer, policy })) !== null) {
            run.checkpoints += 1;
          }
        } catch (error) {
          failures.push(
            new AuditAdapterError(`Signing a checkpoint for ${tenantId} failed`, { cause: error }),
          );
        }
      }
    }

    if (signer !== null) {
      try {
        run.certificates = await certifyErasures(db, signer, limit);
      } catch (error) {
        failures.push(
          new AuditAdapterError('Signing erasure certificates failed', { cause: error }),
        );
      }
    }

    if (anchors.length > 0) {
      const anchored = await publishToAnchors(db, anchors, limit);

      run.anchored = anchored.published;
      run.anchorErrors = anchored.errors;
    }

    if (failures.length > 0) {
      throw new AuditAdapterError(
        `Sealing failed for ${failures.length} of ${tenants.length} tenants; the others were sealed (${run.sealed} entries)`,
        { cause: new AggregateError(failures) },
      );
    }

    return run;
  }

  const unbound = writer(null);
  const instance: Auditeur<Tx> = {
    ...unbound,
    ...readerFor(null),
    database,
    context: {
      run: (context, fn) => runInContext(context, fn),
      get: () => currentStore()?.context,
    },
    bind: (context) => ({ ...writer(context), ...readerFor(context) }),
    seal,
    startSealer: (sealerOptions = {}) => startSealer(seal, sealerOptions),
    async health() {
      const [adapterHealth, ring, now, streamLag] = await Promise.all([
        db.health(),
        keyring(),
        db.now(),
        db.streamLag(100),
      ]);
      const anchorHealth = await Promise.all(
        anchors.map(async (anchor): Promise<AnchorHealth> => {
          const lag = await db.anchorLag(anchor.name);

          return {
            name: anchor.name,
            behind: lag.behind,
            oldestMs:
              lag.oldestCreatedAt === null
                ? null
                : Date.parse(now) - Date.parse(lag.oldestCreatedAt),
          };
        }),
      );
      const signed = ring.verifiers.size > 0;
      const warnings: string[] = [];

      if (!signed) {
        warnings.push(
          'The log is unsigned: anyone who can write to the database can rewrite a chain without being caught. Set signing.',
        );
      } else if (anchors.length === 0) {
        warnings.push(
          'No anchor is configured: whoever holds both the database and the signing key can rewrite history. Add an anchor.',
        );
      }

      if (options.retention === undefined) warnings.push(NO_RETENTION);

      const failing = streamLag.filter((stream) => stream.status === 'failing').length;

      if (failing > 0) {
        warnings.push(`${failing} log stream(s) are failing: their destinations refuse entries.`);
      }

      const stale = await db.closedCoalesceWindows({
        before: new Date(Date.parse(now) - STALE_WINDOW_MS).toISOString(),
        limit: 1,
      });

      if (stale.length > 0) {
        warnings.push(
          'A coalescing window ended over 10 minutes ago and has no summary entry yet: run the delivery worker (deliver() or startDelivery()).',
        );
      }

      return {
        sealing,
        ...adapterHealth,
        signed,
        anchors: anchorHealth,
        streams: streamLag,
        warnings,
      };
    },
    async verify(verifyOptions) {
      const ring = await keyring();

      return verifyChain(db, verifyOptions, { keys: ring.verifiers, anchors, policy });
    },
    async *exportBundle(bundleOptions) {
      yield* exportBundle(db, (await keyring()).verifiers, bundleOptions);
    },
    async evidence(evidenceOptions) {
      const run = await evidenceRun(evidenceOptions);
      const evidence = await collectEvidence(run);

      await recordEvidence(run, evidence, { exported: false, complete: true });

      return evidence;
    },
    async *evidenceExport(evidenceOptions) {
      const run = await evidenceRun({ ...evidenceOptions, sample: 0 });
      const evidence = await collectEvidence(run);
      let complete = false;

      try {
        yield* evidenceFiles({
          deps: readDeps,
          read: run.read,
          control: run.control,
          evidence,
          keys: (await keyring()).verifiers,
        });
        complete = true;
      } finally {
        await recordEvidence(run, evidence, { exported: true, complete });
      }
    },
    coverage: (coverageOptions = {}) =>
      coverage(
        {
          packs: packCheck,
          builtIn: BUILT_IN_ACTIONS,
          db,
          health: () => instance.health(),
          sample: async (tenantId) =>
            (await query({ tenantId, limit: COVERAGE_SAMPLE }, currentStore()?.context)).entries,
        },
        coverageOptions,
      ),
    async publicKeys() {
      return (await keyring()).jwks;
    },
    hold: (holdOptions) => placeHold(lifecycleDeps, holdOptions),
    release: (releaseOptions) => releaseHold(lifecycleDeps, releaseOptions),
    holds: (holdsOptions) => listHolds(lifecycleDeps, holdsOptions),
    erase: (eraseOptions) => erase(lifecycleDeps, eraseOptions),
    redact: (redactOptions) => redact(lifecycleDeps, redactOptions),
    purge: (purgeOptions) => purge(lifecycleDeps, purgeOptions),
    cleanUpPurges: (cleanUpOptions) => cleanUpPurges(lifecycleDeps, cleanUpOptions),
    erasureCertificate: (certificateOptions) =>
      erasureCertificate(lifecycleDeps, certificateOptions),
    retentionReport: (reportOptions) => retentionReport(lifecycleDeps, reportOptions),
    exportForSubject: (exportOptions) => exportForSubject(lifecycleDeps, exportOptions),
    get streams() {
      return streamsApi;
    },
    deliver: (deliverOptions) => deliver(deliveryDeps(), deliverOptions),
    startDelivery: (loopOptions = {}) =>
      startLoop(async () => {
        const run = await deliver(deliveryDeps(), loopOptions);

        return { more: run.more, errors: run.errors };
      }, loopOptions),
    forward: (forwardOptions = {}) => forward(forwardDeps(), forwardOptions),
    startForwarder: (loopOptions = {}) =>
      startLoop(async () => {
        const run = await forward(forwardDeps(), loopOptions);

        return { more: run.more, errors: [] };
      }, loopOptions),
  };

  async function* exportAs(
    exportOptions: ExportOptions,
    reader: AuditContext | undefined,
  ): AsyncGenerator<string> {
    yield* exportPrepared(
      exportOptions,
      await prepareRead(readDeps, { ...exportOptions, reader }, 'export'),
    );
  }

  /**
   * Checks the read before it returns the stream, so a refused or bad export throws here and a
   * handler can answer 403 or 400 instead of a broken download.
   */
  async function exportStreamAs(
    exportOptions: ExportOptions,
    reader: AuditContext | undefined,
  ): Promise<ReadableStream<Uint8Array>> {
    const read = await prepareRead(readDeps, { ...exportOptions, reader }, 'export');

    return toStream(exportPrepared(exportOptions, read));
  }

  async function* exportPrepared(
    exportOptions: ExportOptions,
    read: PreparedRead,
  ): AsyncGenerator<string> {
    const run = { count: 0 };
    let complete = false;

    try {
      yield* exportLines(readDeps, read, {
        ...exportOptions,
        run,
        exportedAt: await db.now(),
      });
      complete = true;
    } finally {
      // Every read of the log is logged, also one the reader stopped early or that failed:
      // the entries already sent were read.
      await recordRead(read, AuditLogExported, {
        metadata: {
          filter: await loggedFilter(readDeps, read),
          format: exportOptions.format,
          count: run.count,
          complete,
        },
      });
    }
  }

  /** The read methods as `bound`, or else the current context, reads them. */
  function readerFor(bound: AuditContext | null): AuditReader {
    function who(): AuditContext | undefined {
      return bound ?? currentStore()?.context;
    }

    return {
      query: (queryOptions = {}) => query(queryOptions, who()),
      export: (exportOptions) => exportAs(exportOptions, who()),
      exportStream: (exportOptions) => exportStreamAs(exportOptions, who()),
    };
  }

  const readDeps: ReadDeps = {
    db,
    keyStore,
    events: byAction,
    authorize: options.authorize,
    defaultTenant: options.tenant?.default,
  };

  /** The entry that records a lifecycle change, built to be written in the change's transaction. */
  async function recorded(
    event: AuditEvent,
    input: Record<string, unknown>,
    tenantId: string,
  ): Promise<Recorded> {
    const current = currentStore();
    const store = newStore(
      { tenantId, actor: current?.context.actor ?? { type: 'system', name: 'auditeur' } },
      current,
    );
    const item = await build({
      prepared: await prepareFor({ event, input, mode: 'log', store }),
      keyStore: await keyStore(),
      tx: null,
      resolvers: options,
      causedBy: null,
      batchId: null,
    });

    return { entry: item.row, seal: sealing === 'inline' };
  }

  const streamDeps: StreamDeps = {
    db,
    keyStore,
    defaultTenant: options.tenant?.default,
    context: () => currentStore()?.context,
    record: recorded,
    destinations: options.destinations ?? {},
    async log(event, input, tenantId) {
      const actor = currentStore()?.context.actor ?? { type: 'system', name: 'auditeur' };

      await writer({ tenantId, actor }).log(event, input as never);
    },
  };

  const streamsApi: Streams = {
    create: (createOptions) => createStream(streamDeps, createOptions),
    update: (updateOptions) => updateStream(streamDeps, updateOptions),
    pause: (ref) => pauseStream(streamDeps, ref),
    resume: (ref) => resumeStream(streamDeps, ref),
    replay: (replayOptions) => replayStream(streamDeps, replayOptions),
    delete: (ref) => deleteStream(streamDeps, ref),
    list: (listOptions) => listStreams(streamDeps, listOptions),
    test: (ref) => testStream(streamDeps, ref),
  };

  function deliveryDeps() {
    return {
      db,
      keyStore,
      read: readDeps,
      alerts,
      destinations: options.destinations ?? {},
      record: recorded,
      closeCoalesceWindows: () => closeCoalesceWindows(DEFAULT_SEAL_LIMIT),
    };
  }

  function forwardDeps() {
    return { intake: database as DatabaseAdapter<unknown>, remote: db };
  }

  const lifecycleDeps: LifecycleDeps = {
    db,
    keyStore,
    keyring,
    retention: options.retention,
    read: readDeps,
    tiers: new Map(options.events.map((event) => [event.action, event.options.tier])),
    context: () => currentStore()?.context,
    record: recorded,
  };

  async function query(
    queryOptions: QueryOptions,
    reader: AuditContext | undefined,
  ): Promise<QueryPage> {
    const read = await prepareRead(readDeps, { ...queryOptions, reader }, 'query');
    const page = await readPage(readDeps, read, queryOptions);
    const order = queryOptions.order ?? 'newest';
    const filterText = await loggedFilter(readDeps, read);
    // One entry per reader and filter per 10 minutes, so paging does not flood the log.
    const window = Math.floor(Date.now() / READ_LOG_WINDOW_MS);
    const dedupe = await sha256Hex(
      JSON.stringify([read.reader?.actor ?? null, filterText, order, window]),
    );

    await recordRead(read, AuditLogViewed, {
      metadata: { filter: filterText, order, count: page.entries.length },
      idempotencyKey: `audit_log.viewed:${dedupe.slice(0, 40)}`,
    });

    return page;
  }

  /** Finds the pack and the control, and asks `authorize` before anything is read. */
  async function evidenceRun(evidenceOptions: EvidenceOptions): Promise<EvidenceRun> {
    const packs = options.packs ?? [];
    const pack = packs.find((candidate) => candidate.id === evidenceOptions.pack);

    if (pack === undefined) {
      throw new AuditValidationError(
        `No pack ${evidenceOptions.pack} in the packs option (it has: ${packs.map((p) => p.id).join(', ') || 'none'})`,
      );
    }

    const control = pack.controls.find((candidate) => candidate.id === evidenceOptions.control);

    if (control === undefined) {
      throw new AuditValidationError(
        `The ${pack.id} pack has no control ${evidenceOptions.control}`,
      );
    }

    const read = await prepareRead(
      readDeps,
      {
        ...(evidenceOptions.tenantId === undefined ? {} : { tenantId: evidenceOptions.tenantId }),
        reader: currentStore()?.context,
      },
      'evidence',
    );

    return {
      deps: readDeps,
      read,
      pack,
      control,
      options: evidenceOptions,
      generatedAt: await db.now(),
      generatedBy: readerName(read),
    };
  }

  async function recordEvidence(
    run: EvidenceRun,
    evidence: Evidence,
    how: EvidenceRecord,
  ): Promise<void> {
    await recordRead(run.read, AuditLogEvidenceGenerated, {
      metadata: {
        pack: run.pack.id,
        packVersion: run.pack.version,
        control: run.control.id,
        period: evidence.period.text,
        counts: evidence.results.map((result) => result.count),
        exported: how.exported,
        complete: how.complete,
      },
    });
  }

  /** Writes an `audit_log.*` entry as the reader, in the tenant read. */
  async function recordRead(
    read: PreparedRead,
    event: AuditEvent,
    input: ReadRecord,
  ): Promise<void> {
    const reader = read.reader;

    await writer({
      tenantId: read.tenantId,
      actor: reader?.actor ?? { type: 'system', name: 'unknown reader' },
      ...(reader?.requestId === undefined ? {} : { requestId: reader.requestId }),
      ...(reader?.origin === undefined ? {} : { origin: reader.origin }),
    }).log(event, input as never);
  }

  const runner: EventRunner = {
    log: (event, input) => unbound.log(event as AuditEvent, input as never),
    deny: (event, input) => unbound.deny(event as AuditEvent, input as never),
    stage: (event, input) => unbound.stage(event as AuditEvent, input as never),
    query: (event, input) => {
      const given = (input ?? {}) as QueryOptions;

      return query(
        { ...given, filter: { ...normalizeFilter(given.filter ?? {}), action: [event.action] } },
        currentStore()?.context,
      );
    },
  };

  for (const event of options.events) bindEvent(event, runner, replaceable);

  return instance;
}

interface Links {
  batchId: string | null;
  causedBy: (cause: Built) => string | null;
}

const NO_LINKS: Links = { batchId: null, causedBy: () => null };

function checkKeys<Tx>(options: AuditeurOptions<Tx>): void {
  const keys = options.keys as unknown;

  if (typeof keys !== 'object' || keys === null) {
    throw new AuditConfigError('keys must be { kek } or a KeyStore');
  }

  if ('kek' in keys) {
    if (typeof keys.kek !== 'string') throw new AuditConfigError('keys.kek must be a string');

    if (keyHome(options).keyStore === undefined) {
      throw new AuditConfigError('This database adapter has no key store: pass keys as a KeyStore');
    }
  }
}

/** The database whose key store `keys: { kek }` uses: the remote store, with split storage. */
function keyHome<Tx>(options: AuditeurOptions<Tx>): DatabaseAdapter<unknown> {
  return (options.storage?.remote ?? options.database) as DatabaseAdapter<unknown>;
}

/** A pack that points at what the log cannot show is a setup error; a short retention, a warning. */
function reportPacks(check: PackCheck): void {
  const problems = checkPacks(check);
  const errors = problems.filter((problem) => problem.level === 'error');

  function line(problem: PackProblem): string {
    return `${problem.pack}${problem.control === undefined ? '' : ` ${problem.control}`}: ${problem.message}`;
  }

  if (errors.length > 0) {
    throw new AuditConfigError(
      `The compliance packs do not fit this setup:\n- ${errors.map(line).join('\n- ')}`,
    );
  }

  for (const problem of problems) console.warn(`auditeur: ${line(problem)}`);
}

function watchMutations<Tx>(options: AuditeurOptions<Tx>): void {
  const dev = options.dev;

  if (typeof dev !== 'object' || dev.auditedTables === undefined) return;

  if (options.database.watchMutations === undefined) {
    throw new AuditConfigError(
      'dev.auditedTables needs an adapter that sees the app’s queries, such as @auditeur/postgres',
    );
  }

  options.database.watchMutations({
    auditedTables: dev.auditedTables,
    onMissing: dev.onMissing ?? 'warn',
  });
}

function checkStorage<Tx>(options: AuditeurOptions<Tx>, sealing: SealingMode): void {
  if (options.storage === undefined) return;

  if (options.database.insertIntake === undefined) {
    throw new AuditConfigError('storage.remote needs a database adapter with an outbox');
  }

  if (sealing === 'inline') {
    throw new AuditConfigError(
      'storage.remote cannot seal inline: entries are sealed in the remote store, after forward()',
    );
  }
}

function checkSealing(sealing: SealingMode, capabilities: AdapterCapabilities): void {
  if (sealing !== 'deferred' && sealing !== 'inline') {
    throw new AuditConfigError('sealing must be deferred or inline');
  }

  if (sealing === 'inline' && capabilities.sealing === 'deferred') {
    throw new AuditConfigError('This database adapter cannot seal inline');
  }
}

function checkIntegrityOptions(policy: CheckpointPolicy, anchors: readonly Anchor[]): void {
  if (!Number.isSafeInteger(policy.every) || policy.every < 1) {
    throw new AuditConfigError('checkpoints.every must be a whole number of 1 or more');
  }

  if (!Number.isFinite(policy.maxAgeMs) || policy.maxAgeMs < 0) {
    throw new AuditConfigError('checkpoints.maxAgeMs must be 0 or more');
  }

  const names = new Set<string>();

  for (const anchor of anchors) {
    if (
      typeof anchor?.name !== 'string' ||
      anchor.name === '' ||
      typeof anchor.publish !== 'function'
    ) {
      throw new AuditConfigError('Each anchor must have a name and a publish() function');
    }

    if (names.has(anchor.name)) {
      throw new AuditConfigError(`Two anchors are named ${anchor.name}: give one a name option`);
    }

    names.add(anchor.name);
  }
}

function startSealer(
  seal: (options: SealRunOptions) => Promise<SealRun>,
  options: SealerOptions,
): Sealer {
  const intervalMs = options.intervalMs ?? DEFAULT_SEAL_INTERVAL_MS;
  const onError = options.onError ?? ((error: unknown) => console.error('auditeur sealer:', error));
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running: Promise<void> | undefined;

  function schedule(delay: number): void {
    if (stopped) return;

    timer = setTimeout(() => {
      running = tick();
    }, delay);
    // A sealer alone should not keep a Node process running.
    (timer as { unref?: () => void }).unref?.();
  }

  async function tick(): Promise<void> {
    let delay = intervalMs;

    try {
      const run = await seal(options.limit === undefined ? {} : { limit: options.limit });

      for (const error of run.anchorErrors) onError(error);

      if (run.more) delay = 0;
    } catch (error) {
      onError(error);
    }

    schedule(delay);
  }

  schedule(0);

  return {
    async stop() {
      stopped = true;
      clearTimeout(timer);
      await running;
    },
  };
}

function registerEvents(list: readonly EventHandle[]): Set<EventHandle> {
  const events = new Set<EventHandle>();
  const actions = new Map<string, EventHandle>();

  for (const item of list) {
    const other = actions.get(item.action);

    if (other !== undefined && other !== item) {
      throw new AuditConfigError(`Two different events are named ${item.action}`);
    }

    actions.set(item.action, item);
    events.add(item);
  }

  return events;
}

async function keyStoreOf<Tx>(options: AuditeurOptions<Tx>): Promise<KeyStore<unknown>> {
  const keys = options.keys;

  if (!('kek' in keys)) return keys as KeyStore<unknown>;

  return keyHome(options).keyStore!(await importKek(keys.kek, keys.kekId));
}
