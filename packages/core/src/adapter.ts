import type { FilterAst } from './query/filter.ts';
import type { ActorType, Outcome, Seal } from './types.ts';

export interface AdapterCapabilities {
  /** `interactive`: the app's own transaction is passed as `tx`. */
  transactions: 'interactive' | 'batch' | 'none';
  /** `inline`: entries can be sealed inside the transaction that writes them. */
  sealing: 'inline' | 'deferred' | 'both';
  /** The most entries one `insert` accepts, or `null` for no limit. */
  maxBatch: number | null;
  /**
   * One transaction writes at a time, as in SQLite. A write of its own transaction, such as a
   * denial, then waits for the app's open transaction to end, and fails when it takes too long.
   */
  singleWriter?: boolean;
}

/** Copies of body fields, kept as columns so they can be searched. */
export interface IndexColumns {
  action: string;
  actorType: ActorType;
  /** A pseudonymous id, never an email. */
  actorId: string | null;
  affectedUserId: string | null;
  targetType: string | null;
  targetId: string | null;
  outcome: Outcome;
  changedFields: string[];
  requestId: string | null;
  /** The agent tool call during which the entry was written. */
  callId: string | null;
  /** For an agent actor: its id, if it has one. */
  agentId: string | null;
  /** For an agent actor: its name. */
  agentName: string | null;
  country: string | null;
  /** Set for external entries only. For internal ones, the column holds `recordedAt`. */
  occurredAt: string | null;
  idempotencyKey: string | null;
  /** The retention tier when written, or `null` (no retention option then) for the default tier. */
  tier: string | null;
}

export type SubjectRole =
  'actor' | 'affected_user' | 'target' | 'operator' | 'principal' | 'issuer' | `pii:${string}`;

/** A person the entry mentions, and how. Lets erasure and subject export find entries. */
export interface SubjectRef {
  subjectId: string;
  role: SubjectRole;
}

/** Lets a person be found by email without storing the email: see `emailIndex()`. */
export interface DirectoryEntry {
  subjectId: string;
  /** HMAC-SHA-256 of the normalized email, under the tenant's `index` key, as hex. */
  emailHmac: string;
}

export interface NewEntry {
  tenantId: string;
  id: string;
  format: number;
  /** The canonical body (spec section 3), stored byte for byte. */
  body: Uint8Array<ArrayBuffer>;
  bodyHash: string;
  index: IndexColumns;
  subjects: SubjectRef[];
  directory: DirectoryEntry[];
}

export interface StoredEntry {
  tenantId: string;
  id: string;
  format: number;
  body: Uint8Array<ArrayBuffer>;
  bodyHash: string;
  index: IndexColumns;
  /** Assigned by the database clock at insert, in milliseconds. */
  recordedAt: string;
  seal: Seal | null;
}

export interface InsertOptions {
  /** Seal the new entries before the transaction commits (ADR 009). */
  seal: boolean;
}

export interface InsertResult {
  entry: StoredEntry;
  /** `false` when the idempotency key was already used: `entry` is the original. */
  inserted: boolean;
}

export interface ScanOptions {
  /** Return entries after this one, in `(recordedAt, id)` order. */
  afterId?: string;
  limit: number;
}

export interface SealOptions {
  limit: number;
}

export interface SealResult {
  sealed: number;
  /** The tenant's newest sequence after this run, or `null` if nothing is sealed yet. */
  lastSequence: number | null;
}

export interface AdapterHealth {
  /** Committed entries that are not sealed yet. */
  pending: number;
  /** How long the oldest of them has waited, by the database clock. */
  oldestPendingMs: number | null;
  /** What is wrong with the tables, such as a missing column. Empty when they are fine. */
  problems: string[];
}

/** Entries waiting in the outbox to be copied to the log database. */
export interface OutboxHealth {
  pending: number;
  /** How long the oldest of them has waited, by the outbox database's clock. */
  oldestPendingMs: number | null;
}

/** One seal of a tenant's chain, with the entry it seals: `null` if the entry is gone. */
export interface ChainLink {
  sequence: number;
  eventId: string;
  prevHash: string | null;
  hash: string;
  sealedAt: string;
  entry: StoredEntry | null;
}

export interface ChainOptions {
  /** The first sequence to return. */
  fromSequence: number;
  limit: number;
}

/** The newest seal of a tenant's chain. */
export interface ChainHead {
  sequence: number;
  hash: string;
}

/**
 * A signed statement that a tenant's chain had `headHash` at `sequence` (spec section 9).
 * It covers every entry up to `sequence` through the hash chain.
 */
export interface Checkpoint {
  tenantId: string;
  sequence: number;
  /** The seal hash at `sequence`, as lowercase hex. */
  headHash: string;
  /** By the database clock, RFC 3339 UTC with milliseconds. */
  createdAt: string;
  keyId: string;
  /** Ed25519 over the canonical payload, as base64url. */
  signature: string;
}

export interface CheckpointRange {
  fromSequence: number;
  /** The last sequence to include, or `null` for no limit. */
  toSequence: number | null;
  limit: number;
}

/**
 * A filter ready for the database: emails are already turned into subject ids. An empty list
 * matches nothing (an email nobody has); a missing key matches everything.
 */
export type ResolvedFilter = FilterAst;

/** Where a page of query results starts. */
export type QueryCursor =
  /** After this entry, in `newest` order: by when it happened, then by id, both descending. */
  | { time: string; id: string }
  /** After this sequence, in `sequence` order. */
  | { sequence: number };

export interface AdapterQuery {
  filter: ResolvedFilter;
  /**
   * `newest`: by when it happened (`occurredAt`, else `recordedAt`), newest first, then id.
   * `sequence`: sealed entries only, in chain order.
   */
  order: 'newest' | 'sequence';
  limit: number;
  after: QueryCursor | null;
}

export interface CheckpointsDueOptions {
  every: number;
  maxAgeMs: number;
  limit: number;
}

/** That an anchor holds a copy of a checkpoint. */
export interface AnchorReceipt {
  anchor: string;
  tenantId: string;
  sequence: number;
  /** What the anchor returned to identify its copy, such as an object version. */
  receipt: string | null;
  /**
   * The anchor already held a different copy of this checkpoint, and keeps it: the database was
   * restored from an old backup, or changed. `verify()` with `anchors: true` reports it.
   */
  disagrees: boolean;
}

export interface AnchorLag {
  /** Checkpoints the anchor has no copy of yet. */
  behind: number;
  /** When the oldest of them was made. */
  oldestCreatedAt: string | null;
  /** Receipts with `disagrees`: checkpoints whose copy in the anchor is a different one. */
  disagrees: number;
}

export interface TamperedBody {
  body: Uint8Array<ArrayBuffer>;
  bodyHash: string;
}

export interface TamperedColumn {
  name: keyof IndexColumns;
  value: unknown;
}

/**
 * What someone with write access to the tables could do behind the adapter's back. Only the
 * conformance suite uses it, to check that `verify()` catches each change.
 */
export interface Tamper {
  /** Replaces the stored body and the body hash stored with it. */
  setBody(tenantId: string, id: string, body: TamperedBody): Promise<void>;
  setColumn(tenantId: string, id: string, column: TamperedColumn): Promise<void>;
  deleteEntry(tenantId: string, id: string): Promise<void>;
  deleteSeal(tenantId: string, sequence: number): Promise<void>;
  setSeal(
    tenantId: string,
    sequence: number,
    seal: { prevHash: string | null; hash: string },
  ): Promise<void>;
  setHead(tenantId: string, head: ChainHead): Promise<void>;
  deleteCheckpoint(tenantId: string, sequence: number): Promise<void>;
  setCheckpoint(checkpoint: Checkpoint): Promise<void>;
  /** Stores a purge record as given, signed or not. */
  insertPurgeRecord(record: PurgeRecord): Promise<void>;
}

export interface DataKey {
  kid: string;
  key: CryptoKey;
}

/**
 * Keys a tenant has one of: `secret-hmac` fingerprints secrets, `index` hashes emails,
 * `config` encrypts its streams' destination settings.
 */
export type TenantKeyScope = 'secret-hmac' | 'index' | 'config';

/** The keys one entry needs. */
export interface KeyRequest {
  /** Subjects whose personal data the entry holds. */
  subjects: readonly string[];
  tenant: readonly TenantKeyScope[];
  /** A new key, used by this entry only, for values that belong to no one. */
  entry: boolean;
  /** The entry the new key is for, so redaction and purge can find it. */
  entryId?: string;
}

export interface KeySet {
  subjects: ReadonlyMap<string, DataKey>;
  tenant: ReadonlyMap<TenantKeyScope, DataKey>;
  entry: DataKey | null;
}

/** The key-encryption key: wraps every data key at rest. */
export interface KeyEncryptionKey {
  id: string;
  key: CryptoKey;
}

/**
 * Stores data keys, wrapped with the KEK. `getKey` returns `null` once a key is destroyed:
 * that is how erasure and redaction work.
 */
export interface KeyStore<Tx = unknown> {
  /**
   * Gets or creates every key one entry needs, in one call. Keys created with `tx` are kept
   * only if it commits. A subject whose key was destroyed gets a new one.
   */
  keysFor(tx: Tx | null, tenantId: string, request: KeyRequest): Promise<KeySet>;
  /** With `tx`, also finds keys that `tx` created and has not committed yet. */
  getKey(tenantId: string, kid: string, tx?: Tx | null): Promise<DataKey | null>;
  /** Returns the kids it destroyed: a kid already destroyed, or not in the store, is left out. */
  destroy(tenantId: string, kids: string[]): Promise<string[]>;
  /** Every key a subject has had, destroyed ones too: for a subject export. */
  subjectKids(tenantId: string, subjectId: string): Promise<string[]>;
  /**
   * Wraps the next `limit` live keys that are under another KEK with the current one, from
   * `after` (`null`: the start), in a fixed order. A key that changed or was destroyed
   * meanwhile is left alone. Throws `AuditConfigError` for a key under a KEK this store was
   * not given.
   */
  rewrap?(limit: number, after: string | null): Promise<RewrapBatch>;
}

/** What one `KeyStore.rewrap` call did. */
export interface RewrapBatch {
  /** The KEK the keys are now wrapped with: the store's current one. */
  kekId: string;
  /** Where the next call starts, or `null` when no key is left. */
  next: string | null;
  /** How many it rewrapped in each tenant. */
  tenants: { tenantId: string; count: number }[];
}

/** While active, erase, redact and purge leave the entries a hold covers alone. */
export interface Hold {
  tenantId: string;
  holdId: string;
  /** Covers only entries that mention this person. `null`: every person. */
  subjectId: string | null;
  /** Covers only entries that match. `null`: every entry. Emails are already subject ids. */
  filter: ResolvedFilter | null;
  reason: string;
  placedBy: string;
  placedAt: string;
  releasedBy: string | null;
  releasedAt: string | null;
}

export type NewHold = Pick<
  Hold,
  'tenantId' | 'holdId' | 'subjectId' | 'filter' | 'reason' | 'placedBy'
>;

/**
 * Every lifecycle change writes its own entry in the same transaction, so the change and its
 * record commit together.
 */
export interface Recorded {
  entry: NewEntry;
  /** Seal the entry before the transaction commits, as `InsertOptions.seal`. */
  seal: boolean;
}

export interface PlaceHoldRequest extends Recorded {
  hold: NewHold;
}

export interface ReleaseHoldRequest extends Recorded {
  tenantId: string;
  holdId: string;
  releasedBy: string;
}

export interface EraseRequest extends Recorded {
  tenantId: string;
  subjectId: string;
  requestRef: string | null;
  /**
   * Set with split storage, where the keys live in the app's database: destroys the subject's
   * keys there and returns their kids. The adapter calls it in its transaction, after the hold
   * check, instead of touching a key table of its own.
   */
  destroyKeys?: () => Promise<string[]>;
}

/** What an erasure did, stored with it so the sealer can sign a certificate once it is sealed. */
export interface ErasureReceipt {
  tenantId: string;
  /** The `data.erased` entry. */
  eventId: string;
  subjectId: string;
  requestRef: string | null;
  /** The subject keys destroyed: none when the person was already erased. */
  kidsDestroyed: string[];
  /** Entries that mention the person. */
  entriesAffected: number;
  /** By the database clock. */
  erasedAt: string;
}

export interface EraseResult {
  entry: StoredEntry;
  receipt: ErasureReceipt;
}

export interface RedactRequest extends Recorded {
  tenantId: string;
  entryId: string;
  /** As `EraseRequest.destroyKeys`, for the entry's own keys. */
  destroyKeys?: () => Promise<string[]>;
}

export interface RedactResult {
  entry: StoredEntry;
  kidsDestroyed: string[];
}

export interface PurgePlanRequest {
  tenantId: string;
  tier: string;
  /** `true`: entries with no tier are in this one. */
  isDefault: boolean;
  /** Entries that happened before this time are past their retention. */
  before: string;
  /** The most entries one purge removes. */
  limit: number;
}

export interface PurgePlan {
  /** Sealed entries past retention and under no hold, as `[first, last]` sequence ranges. */
  ranges: Array<[number, number]>;
  count: number;
  /** The active holds when planned. The purge refuses to run if they changed since. */
  holdIds: string[];
}

/**
 * A signed statement that the entries at these sequences were deleted on purpose (spec
 * section 11). `verify()` accepts a missing entry only when a record lists it.
 */
export interface PurgeRecord {
  tenantId: string;
  purgeId: string;
  tier: string;
  /** RFC 3339 UTC with milliseconds. */
  before: string;
  ranges: Array<[number, number]>;
  count: number;
  createdAt: string;
  keyId: string;
  /** Ed25519 over the canonical payload, as base64url. */
  signature: string;
}

/** What a purge removed from the log, so their keys can go too. */
export interface PurgedKeys {
  /** Purged entries: their own keys go. */
  entryIds: string[];
  /** People the purged entries mentioned whom no entry left in the log mentions. */
  subjectIds: string[];
}

/**
 * Set with split storage, where the keys live in the app's database: deletes there the keys
 * of what a purge removed. The adapter calls it in the transaction that removes them, instead
 * of touching a key table of its own.
 */
export type ForgetKeys = (gone: PurgedKeys) => Promise<void>;

export interface PurgeRequest extends Recorded {
  record: PurgeRecord;
  holdIds: string[];
  /** For an adapter that cleans up inside `purge()` itself. */
  forgetKeys?: ForgetKeys;
}

export interface CleanUpRequest {
  tenantId: string;
  /** Entries per batch: each batch is a transaction of its own. */
  batch: number;
  forgetKeys?: ForgetKeys;
}

export interface PurgeResult {
  /**
   * The `audit_log.purged` entry. `null` when every entry in the record's ranges was already
   * deleted by another purge: then nothing is stored, not even the record.
   */
  entry: StoredEntry | null;
  deleted: number;
  /** Whole partitions dropped instead of deleting their rows one by one. */
  partitionsDropped: number;
}

/** A signed erasure certificate (spec section 12), made by the sealer. */
export interface ErasureCertificate {
  tenantId: string;
  eventId: string;
  /** The canonical payload that was signed, as JSON text. */
  payload: string;
  keyId: string;
  signature: string;
}

/** An erasure whose `data.erased` entry is sealed, and that has no certificate yet. */
export interface UncertifiedErasure {
  receipt: ErasureReceipt;
  sequence: number;
}

export type StreamStatus = 'active' | 'paused' | 'failing';

/** A tenant's log stream: where its sealed entries are delivered, and how far it has got. */
export interface Stream {
  tenantId: string;
  streamId: string;
  destinationType: string;
  /** The destination's options, encrypted with the tenant's `config` key, as JSON text. */
  config: string;
  /** Which entries it receives. `null`: every entry. Emails are already subject ids. */
  filter: ResolvedFilter | null;
  pii: 'mask' | 'decrypt';
  /** The last sequence delivered (or skipped as not matching). 0 before the first. */
  cursor: number;
  status: StreamStatus;
  /** Failed sends in a row. */
  failures: number;
  lastError: string | null;
  lastDeliveredAt: string | null;
  /** When the worker may try again after a failure. `null`: now. */
  nextAttemptAt: string | null;
  createdAt: string;
}

export type NewStream = Pick<
  Stream,
  'tenantId' | 'streamId' | 'destinationType' | 'config' | 'filter' | 'pii' | 'cursor'
>;

export interface CreateStreamRequest extends Recorded {
  stream: NewStream;
}

/** What a stream change sets. Left out: unchanged. */
export interface StreamChange {
  status?: StreamStatus;
  config?: string;
  destinationType?: string;
  filter?: ResolvedFilter | null;
  pii?: 'mask' | 'decrypt';
  /** For a replay: deliver again everything after this sequence. */
  cursor?: number;
}

export interface UpdateStreamRequest extends Recorded {
  tenantId: string;
  streamId: string;
  change: StreamChange;
}

export interface DeleteStreamRequest extends Recorded {
  tenantId: string;
  streamId: string;
}

export interface StreamDelivered {
  tenantId: string;
  streamId: string;
  /** The cursor the batch was read from: the move only happens if it is still there. */
  from: number;
  to: number;
  /** `true` when entries were sent; `false` when the cursor only skips entries that did not match. */
  sent: boolean;
}

export interface StreamFailed {
  tenantId: string;
  streamId: string;
  /** The cursor the failed batch was read from: a stream changed since is left alone. */
  from: number;
  error: string;
  nextAttemptAt: string;
  /** Set when this failure makes the stream `failing`: its entry is written with the change. */
  recorded: Recorded | null;
}

export interface MutationWatch {
  /** Table names, as the app's SQL writes them, without a schema. */
  auditedTables: readonly string[];
  onMissing: 'warn' | 'throw';
}

/** A stream that is behind, paused or failing. */
export interface StreamLag {
  tenantId: string;
  streamId: string;
  status: StreamStatus;
  failures: number;
  lastError: string | null;
  lastDeliveredAt: string | null;
  /** Sealed entries after its cursor: not sent, or not yet checked against its filter. */
  behind: number;
}

export interface ClaimStreamsQuery {
  now: string;
  /** Claimed streams are not handed out again before this time, unless delivered or failed. */
  until: string;
  limit: number;
}

export interface TenantsQuery {
  after: string | null;
  limit: number;
}

export interface ClosedWindowsQuery {
  before: string;
  limit: number;
}

/** Where an alert rule has got in a tenant's chain, and when it last sent. */
export interface AlertState {
  tenantId: string;
  ruleId: string;
  cursor: number;
  lastFiredAt: string | null;
}

export interface CoalesceHit {
  tenantId: string;
  action: string;
  /** HMAC of the key, under the tenant's `secret-hmac` key, as hex. */
  keyHash: string;
  windowStart: string;
  windowEnd: string;
  /**
   * The event's `coalesce.after`, kept with the window when it opens, so the worker that writes
   * the summary needs no event definitions.
   */
  after: number;
}

/** A closed coalescing window: the summary entry is still to be written. */
export interface CoalesceWindow extends CoalesceHit {
  count: number;
  firstAt: string;
  lastAt: string;
}

export interface CloseCoalesceRequest {
  window: CoalesceWindow;
  /** The summary entry, written with the delete. `null` when no entry was held back. */
  recorded: Recorded | null;
  /** With split storage: the summary goes to the outbox, as the app's own entries do. */
  outbox: boolean;
}

/** An entry in the outbox, waiting to be copied to the log database. */
export interface IntakeEntry {
  entry: NewEntry;
  /** By the app database's clock; kept when the entry is copied. */
  recordedAt: string;
}

export interface TierCount {
  /** `null`: entries with no tier. */
  tier: string | null;
  count: number;
  oldest: string | null;
}

/**
 * Where entries are stored. Every adapter must pass `describeAdapterConformance` from
 * `auditeur/adapter-tests`, and must refuse what it cannot do instead of faking it.
 */
export interface DatabaseAdapter<Tx = unknown> {
  readonly capabilities: AdapterCapabilities;
  /** Inserts all rows or none. With `tx`, inside the app's transaction. */
  insert(tx: Tx | null, rows: NewEntry[], options?: InsertOptions): Promise<InsertResult[]>;
  /**
   * Runs `fn` in a transaction of the adapter's own and passes it as `tx` to the adapter's
   * methods and its key store. A write made outside the app's transactions uses it, so the
   * keys it reads stay locked until its entry is inserted.
   */
  ownTransaction?<T>(fn: (tx: Tx) => Promise<T>): Promise<T>;
  getById(tenantId: string, id: string): Promise<StoredEntry | null>;
  scan(tenantId: string, options: ScanOptions): Promise<StoredEntry[]>;
  /** One page of the tenant's entries that match the filter. */
  query(tenantId: string, query: AdapterQuery): Promise<StoredEntry[]>;
  /** How many of the tenant's entries match the filter. */
  count(tenantId: string, filter: ResolvedFilter): Promise<number>;
  /** Every action written by any tenant since `since`, by `recordedAt`, in no order. */
  actionsSince(since: string): Promise<string[]>;
  /** When Auditeur's tables were made: no entry can be older. `null` if not known. */
  loggingStartedAt(): Promise<string | null>;
  /** The subjects whose email has one of these HMACs (see `emailIndex()`). */
  subjectsByEmail(tenantId: string, emailHmacs: readonly string[]): Promise<string[]>;
  /**
   * Assigns sequences and seal hashes to the tenant's unsealed entries, oldest first. Returns
   * `sealed: 0` at once if another sealer is working on the tenant.
   */
  seal(tenantId: string, options: SealOptions): Promise<SealResult>;
  /** Tenants with unsealed entries, the longest waiting first. */
  pendingTenants(options: SealOptions): Promise<string[]>;
  health(): Promise<AdapterHealth>;
  /**
   * The database clock, RFC 3339 UTC with milliseconds. With `tx`, asks in the app's
   * transaction, so a write that holds a connection needs no second one.
   */
  now(tx?: Tx | null): Promise<string>;
  /** Seals in sequence order from `fromSequence`, each with its entry. */
  chain(tenantId: string, options: ChainOptions): Promise<ChainLink[]>;
  /** The tenant's newest seal, or `null` before the first one. */
  head(tenantId: string): Promise<ChainHead | null>;
  /** The tenant's unsealed entries, oldest first. */
  unsealed(tenantId: string, options: { limit: number }): Promise<StoredEntry[]>;
  /** Stores a checkpoint. A second one for the same tenant and sequence is ignored. */
  insertCheckpoint(checkpoint: Checkpoint): Promise<void>;
  /** Checkpoints in sequence order. */
  checkpoints(tenantId: string, range: CheckpointRange): Promise<Checkpoint[]>;
  latestCheckpoint(tenantId: string): Promise<Checkpoint | null>;
  /**
   * Tenants due a checkpoint: their newest seal is past their newest checkpoint by `every`
   * seals, or the first seal past it is `maxAgeMs` old. The longest waiting first.
   */
  checkpointsDue(options: CheckpointsDueOptions): Promise<string[]>;
  /** Records an anchor's copy of a checkpoint. A second receipt for the same copy is ignored. */
  insertAnchorReceipt(receipt: AnchorReceipt): Promise<void>;
  /** Checkpoints `anchor` has no receipt for, oldest first. */
  unanchored(anchor: string, options: { limit: number }): Promise<Checkpoint[]>;
  anchorLag(anchor: string): Promise<AnchorLag>;
  /** Places a hold. Waits for an erase, redact or purge of the tenant in progress. */
  placeHold(request: PlaceHoldRequest): Promise<Hold>;
  /** Releases an active hold. `null` when there is no such hold, or it is already released. */
  releaseHold(request: ReleaseHoldRequest): Promise<Hold | null>;
  holds(tenantId: string, options: { active: boolean }): Promise<Hold[]>;
  /**
   * Destroys the subject's keys and their directory rows, and writes the entry, in one
   * transaction. Throws `AuditHoldError` when an active hold covers an entry about them.
   */
  erase(request: EraseRequest): Promise<EraseResult>;
  /** Destroys the entry's own key. Throws `AuditHoldError` when an active hold covers it. */
  redact(request: RedactRequest): Promise<RedactResult>;
  /** Entries that mention the subject in any role, oldest first, after the entry `after`. */
  subjectEntries(
    tenantId: string,
    subjectId: string,
    options: { after: string | null; limit: number },
  ): Promise<StoredEntry[]>;
  planPurge(request: PurgePlanRequest): Promise<PurgePlan>;
  /**
   * Stores the record and deletes the entries it lists, with the keys no other entry needs, in
   * one transaction. Throws `AuditHoldError` when the active holds are not `holdIds`.
   */
  purge(request: PurgeRequest): Promise<PurgeResult>;
  /**
   * Deletes what purged entries leave behind, for every purge of the tenant not cleaned up
   * yet: their subject references, idempotency keys and own keys, then the keys and directory
   * rows of people no remaining entry mentions. In batches, so no lock is held for long. Returns
   * how many purges it finished.
   */
  cleanUpPurges(request: CleanUpRequest): Promise<number>;
  /** The tenant's purge records, oldest first. */
  purgeRecords(tenantId: string): Promise<PurgeRecord[]>;
  /** How many entries each tier holds, and the oldest. */
  tierCounts(tenantId: string): Promise<TierCount[]>;
  uncertifiedErasures(options: { limit: number }): Promise<UncertifiedErasure[]>;
  /** Stores a certificate. A second one for the same entry is ignored. */
  insertCertificate(certificate: ErasureCertificate): Promise<void>;
  certificate(tenantId: string, eventId: string): Promise<ErasureCertificate | null>;
  createStream(request: CreateStreamRequest): Promise<Stream>;
  /** `null` when there is no such stream. */
  updateStream(request: UpdateStreamRequest): Promise<Stream | null>;
  deleteStream(request: DeleteStreamRequest): Promise<boolean>;
  streams(tenantId: string): Promise<Stream[]>;
  /**
   * Claims streams of every tenant that are not paused, may be tried now and have sealed
   * entries after their cursor, the longest waiting first: sets their `nextAttemptAt` to
   * `until`, so another worker skips them. Two workers never claim one stream at once.
   */
  claimStreams(query: ClaimStreamsQuery): Promise<Stream[]>;
  /** Moves the cursor, if it is still at `from`. `false` when the stream changed meanwhile. */
  streamDelivered(delivered: StreamDelivered): Promise<boolean>;
  streamFailed(failed: StreamFailed): Promise<void>;
  /** Streams of every tenant that are behind or not active, the furthest behind first. */
  streamLag(limit: number): Promise<StreamLag[]>;
  /** Tenants with sealed entries, in id order, after `after`. */
  tenants(query: TenantsQuery): Promise<string[]>;
  alertState(tenantId: string, ruleId: string): Promise<AlertState | null>;
  setAlertState(state: AlertState): Promise<void>;
  /**
   * Counts one more entry in a coalescing window, in the write's transaction. Returns the count
   * after it: above the event's `after`, the entry is not written.
   */
  coalesce(tx: Tx | null, hit: CoalesceHit): Promise<number>;
  /** Windows that ended before `before`, oldest first. */
  closedCoalesceWindows(query: ClosedWindowsQuery): Promise<CoalesceWindow[]>;
  /** Deletes the window and writes its summary entry, if any, in one transaction. */
  closeCoalesceWindow(request: CloseCoalesceRequest): Promise<void>;
  /**
   * The outbox, with split storage, in the app's database: entries are written here, in the
   * app's transaction, and copied to the log database by `forward()`.
   */
  insertIntake?(tx: Tx | null, rows: NewEntry[]): Promise<InsertResult[]>;
  intake?(options: { limit: number }): Promise<IntakeEntry[]>;
  deleteIntake?(keys: readonly { tenantId: string; id: string }[]): Promise<void>;
  intakeHealth?(): Promise<OutboxHealth>;
  /**
   * With split storage, in the app's database: deletes the keys of what a purge removed from
   * the log. A person's key stays while an entry in the outbox mentions them.
   */
  forgetKeys?(tenantId: string, gone: PurgedKeys): Promise<void>;
  /**
   * With split storage, in the app's database, in one transaction: waits for the writes that
   * already read the person's keys, then destroys the keys and returns their kids. Returns
   * `null`, and destroys nothing, when an entry in the outbox mentions the person: an erasure
   * must count and hold-check it first, once `forward()` has copied it.
   */
  destroySubjectKeys?(tenantId: string, subjectId: string): Promise<string[] | null>;
  /**
   * Stores entries copied from an outbox, keeping their `recordedAt`. An entry already stored
   * (a copy that was retried) is skipped. Returns how many were new.
   */
  insertForwarded(rows: readonly IntakeEntry[]): Promise<number>;
  /**
   * Dev only: from now on, a transaction of the app's that changes one of `auditedTables` and
   * commits with no audit entry warns or throws. Adapters that cannot see the app's queries
   * leave it out, and `auditeur()` then refuses `dev.auditedTables`.
   */
  watchMutations?(watch: MutationWatch): void;
  /** A key store kept in the same database, used when the app passes `keys: { kek }`. */
  /** `readWith`: other KEKs it unwraps keys with, and never wraps new ones with. */
  keyStore?(kek: KeyEncryptionKey, readWith?: readonly KeyEncryptionKey[]): KeyStore<Tx>;
}
