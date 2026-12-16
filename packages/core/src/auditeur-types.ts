import type {
  DatabaseAdapter,
  ErasureCertificate,
  ErasureReceipt,
  Hold,
  KeyStore,
  OutboxHealth,
  StreamLag,
} from './adapter.ts';
import type {
  CompliancePack,
  Coverage,
  CoverageOptions,
  Evidence,
  EvidenceFile,
  EvidenceOptions,
} from './compliance/index.ts';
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
  StreamRef,
  StreamsOptions,
  StreamView,
  UpdateStreamOptions,
} from './delivery/index.ts';
import type {
  AuditContext,
  DefOf,
  DenyInput,
  EventHandle,
  EventMap,
  LogInput,
  StagedEntry,
  StageInput,
  TypedView,
} from './events/index.ts';
import type {
  Anchor,
  CheckpointPolicy,
  ExportBundleOptions,
  Jwks,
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
  PurgeOptions,
  PurgeReport,
  RedactOptions,
  RedactReceipt,
  ReleaseOptions,
  RetentionOptions,
  RetentionReport,
  RewrapOptions,
  RewrapReport,
  SubjectExportOptions,
} from './lifecycle/index.ts';
import type { Resolvers } from './pipeline/index.ts';
import type { Authorize, ExportOptions, QueryOptions, QueryPage } from './query/index.ts';
import type { StreamTestResult } from './source.ts';
import type { AuditEntry } from './types.ts';

export interface KekOptions {
  /** 32 random bytes in base64url. Generate one with `generateKek()`. */
  kek: string;
  /** Names the KEK, so it can be rotated later. Defaults to `kek_1`. */
  kekId?: string;
  /**
   * Other KEKs, by id, that keys may still be wrapped with: they unwrap keys, and never wrap
   * new ones. For a rotation; `rewrapKeys()` moves every key to `kek`.
   */
  readWith?: readonly { kek: string; kekId: string }[];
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

export interface AuditeurOptions<Tx, E extends EventMap = EventMap> extends Resolvers {
  database: DatabaseAdapter<Tx>;
  /**
   * Every event this instance writes, by the name you call it with: `{ MemberRoleUpdated }`
   * gives `audit.log.MemberRoleUpdated()` (ADR 002).
   */
  events: E;
  /** The KEK, for a key store in `database`, or a key store of your own. */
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
  /**
   * When the sealer signs a checkpoint. Defaults to every 1000 entries or 5 minutes. `verify()`
   * reports `checkpoint_overdue` against this policy, so an instance that only verifies must
   * get the same value as the sealer. An instance with neither this nor `signing.current` does
   * not check for overdue checkpoints.
   */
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
   * Where streams may send. Tenant admins choose stream URLs, so by default streams refuse
   * localhost, private networks and cloud metadata addresses.
   */
  streams?: StreamsOptions;
  /**
   * Split storage, when the log must live in another database than the app's data. Use it only
   * when you must: it adds a step and a delay.
   *
   * - `database`, the app's database, keeps what a write needs, all written in the app's
   *   transaction: the outbox (`auditeur_intake`), the data keys (`auditeur_keys`) and the
   *   coalescing counters (`auditeur_coalesce`).
   * - `log` keeps everything else: entries, seals, checkpoints, holds, streams. Its data is
   *   encrypted, and its keys are not in it. `forward()` copies the outbox there.
   *
   * Writes need only `database`. Anything that reads, decrypts, erases or delivers needs both.
   */
  storage?: { log: DatabaseAdapter<unknown> };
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
  /**
   * Anchors that failed, and anchors that hold a different copy of a checkpoint. They never fail
   * the run. A failed copy is retried on the next run; a different copy is kept and reported.
   */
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
  /**
   * With `storage.log`: entries in the outbox, not copied to the log database yet, so not in
   * `pending`. Alert when `oldestPendingMs` passes about 60 s. `null` without split storage.
   */
  outbox: OutboxHealth | null;
  /**
   * What is wrong with the database tables, of both databases with split storage. While there are
   * problems, the checks that read the tables are skipped: `outbox` is `null`, and `anchors` and
   * `streams` are empty.
   */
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
  /**
   * Checkpoints whose copy in this anchor differs from the database's: the database was
   * restored from an old backup, or changed. Should always be 0.
   */
  disagrees: number;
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

/** `audit.log.Event(input)`: one method per event in `events`. */
export type LogMethods<E extends EventMap, Tx> = {
  readonly [K in keyof E]: (input: LogInput<DefOf<E[K]>, Tx>) => Promise<AuditEntry>;
};

/** `audit.deny.Event(input)`: one method per event in `events`. */
export type DenyMethods<E extends EventMap> = {
  readonly [K in keyof E]: (input: DenyInput<DefOf<E[K]>>) => Promise<AuditEntry>;
};

/** `audit.stage.Event(input)`: one method per event in `events`. */
export type StageMethods<E extends EventMap> = {
  readonly [K in keyof E]: (input: StageInput<DefOf<E[K]>>) => Promise<StagedEntry>;
};

/** `audit.read.Event(options)`: one event's entries, with `changes` and `metadata` typed. */
export type ReadMethods<E extends EventMap> = {
  readonly [K in keyof E]: (options?: QueryOptions) => Promise<QueryPage<TypedView<DefOf<E[K]>>>>;
};

/** An instance, or what `audit.bind()` returns: what the integrations take. */
export interface AuditInstance {
  /** Whether this instance writes the event: it was in `events`, or is built in. */
  has(event: EventHandle): boolean;
}

/** The write methods, with a context bound in. */
export interface AuditWriter<Tx, E extends EventMap = EventMap> extends AuditInstance {
  /** Writes an entry in `tx`, the transaction of the change it records. */
  readonly log: LogMethods<E, Tx>;
  /** Writes a denial, in its own transaction: the business transaction usually rolls back. */
  readonly deny: DenyMethods<E>;
  /** Checks an entry without writing it, for `logLinked()` and `logBatch()`. */
  readonly stage: StageMethods<E>;
  /**
   * Writes a cause and its effects in one insert. Each effect's `causedBy` is the cause's id.
   * If the cause has an `idempotencyKey` that was already written (a retry), the effects are
   * not written again, and only the original cause is returned.
   */
  logLinked(input: LinkedInput<Tx>): Promise<AuditEntry[]>;
  /** Writes entries in one insert, all or none, with a shared `batchId`. */
  logBatch(input: BatchInput<Tx>): Promise<AuditEntry[]>;
}

/**
 * Reading the log. Each method takes its reader (for `authorize` and for the read's own log
 * entry) from the context when it is called, so an export streamed after a request handler
 * returns is still read as that request's actor.
 */
export interface AuditReader<E extends EventMap = EventMap> {
  /**
   * One page of a tenant's entries that match a filter, decrypted as `authorize` allows.
   * Logged as `audit_log.viewed`: once per reader and filter per 10 minutes.
   */
  query(options?: QueryOptions): Promise<QueryPage>;
  /** `query()` for one event's entries, with `changes` and `metadata` typed. */
  readonly read: ReadMethods<E>;
  /** The matching entries as CSV or NDJSON, streamed. Logged as `audit_log.exported`. */
  export(options: ExportOptions): AsyncIterable<string>;
  /**
   * `export()` as UTF-8 bytes, for a `Response` body. It checks `authorize`, the tenant and the
   * filter before it resolves, so a refused export throws before any response is sent.
   * Cancelling the stream stops the read, which is still logged, with the entries read so far.
   */
  exportStream(options: ExportOptions): Promise<ReadableStream<Uint8Array>>;
}

export interface Auditeur<Tx, E extends EventMap = EventMap>
  extends AuditWriter<Tx, E>, AuditReader<E> {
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
  bind(context: AuditContext): AuditWriter<Tx, E> & AuditReader<E>;
  /** Seals unsealed entries once. Call it from a cron job when nothing can run in the background. */
  seal(options?: SealRunOptions): Promise<SealRun>;
  /** Seals in a loop, for long-running servers. */
  startSealer(options?: SealerOptions): Sealer;
  health(): Promise<Health>;
  /** Checks one tenant's chain, checkpoints and, with `anchors: true`, the anchors' copies. */
  verify(options: VerifyOptions): Promise<VerifyReport>;
  /**
   * A range of the chain as NDJSON lines anyone can check with `verifyBundle()`. Checked by
   * `authorize` and logged as `audit_log.exported`, like any export.
   */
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
  /**
   * After a KEK rotation: wraps every data key with `keys.kek`, so the KEKs in
   * `keys.readWith` can be dropped. Logs each batch in each tenant it touched. Safe to run
   * again: it picks up where it stopped.
   */
  rewrapKeys(options?: RewrapOptions): Promise<RewrapReport>;
  /** A tenant's log streams: where its sealed entries are delivered. Each change is logged. */
  readonly streams: Streams;
  /**
   * One delivery run: each due stream sends its next batch, then the alert rules run. For cron
   * jobs and serverless; `startDelivery()` loops it.
   */
  deliver(options?: DeliverOptions): Promise<DeliveryRun>;
  startDelivery(options?: DeliverOptions & LoopOptions): Sealer;
  /** With split storage: copies the outbox to the log database, once. */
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
