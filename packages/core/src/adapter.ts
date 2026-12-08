import type { FilterAst } from './query/filter.ts';
import type { ActorType, Outcome, Seal } from './types.ts';

export interface AdapterCapabilities {
  /** `interactive`: the app's own transaction is passed as `tx`. */
  transactions: 'interactive' | 'batch' | 'none';
  /** `inline`: entries can be sealed inside the transaction that writes them. */
  sealing: 'inline' | 'deferred' | 'both';
  /** The most entries one `insert` accepts, or `null` for no limit. */
  maxBatch: number | null;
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
  country: string | null;
  /** Set for external entries only. For internal ones, the column holds `recordedAt`. */
  occurredAt: string | null;
  idempotencyKey: string | null;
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
}

export interface AnchorLag {
  /** Checkpoints the anchor has no copy of yet. */
  behind: number;
  /** When the oldest of them was made. */
  oldestCreatedAt: string | null;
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
}

export interface DataKey {
  kid: string;
  key: CryptoKey;
}

/** Keys a tenant has one of: `secret-hmac` fingerprints secrets, `index` hashes emails. */
export type TenantKeyScope = 'secret-hmac' | 'index';

/** The keys one entry needs. */
export interface KeyRequest {
  /** Subjects whose personal data the entry holds. */
  subjects: readonly string[];
  tenant: readonly TenantKeyScope[];
  /** A new key, used by this entry only, for values that belong to no one. */
  entry: boolean;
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
  destroy(tenantId: string, kids: string[]): Promise<void>;
}

/**
 * Where entries are stored. Every adapter must pass `describeAdapterConformance` from
 * `auditeur/adapter-tests`, and must refuse what it cannot do instead of faking it.
 */
export interface DatabaseAdapter<Tx = unknown> {
  readonly capabilities: AdapterCapabilities;
  /** Inserts all rows or none. With `tx`, inside the app's transaction. */
  insert(tx: Tx | null, rows: NewEntry[], options?: InsertOptions): Promise<InsertResult[]>;
  getById(tenantId: string, id: string): Promise<StoredEntry | null>;
  scan(tenantId: string, options: ScanOptions): Promise<StoredEntry[]>;
  /** One page of the tenant's entries that match the filter. */
  query(tenantId: string, query: AdapterQuery): Promise<StoredEntry[]>;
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
  /** The database clock, RFC 3339 UTC with milliseconds. */
  now(): Promise<string>;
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
  /** A key store kept in the same database, used when the app passes `keys: { kek }`. */
  keyStore?(kek: KeyEncryptionKey): KeyStore<Tx>;
}
