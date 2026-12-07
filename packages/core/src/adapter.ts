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
  /**
   * Assigns sequences and seal hashes to the tenant's unsealed entries, oldest first. Returns
   * `sealed: 0` at once if another sealer is working on the tenant.
   */
  seal(tenantId: string, options: SealOptions): Promise<SealResult>;
  /** Tenants with unsealed entries, the longest waiting first. */
  pendingTenants(options: SealOptions): Promise<string[]>;
  health(): Promise<AdapterHealth>;
  /** A key store kept in the same database, used when the app passes `keys: { kek }`. */
  keyStore?(kek: KeyEncryptionKey): KeyStore<Tx>;
}
