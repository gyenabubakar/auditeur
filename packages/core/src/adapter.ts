import type { ActorType, Outcome, Seal } from './types.ts';

export interface AdapterCapabilities {
  /** `interactive`: the app's own transaction is passed as `tx`. */
  transactions: 'interactive' | 'batch' | 'none';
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

export interface NewEntry {
  tenantId: string;
  id: string;
  format: number;
  /** The canonical body (spec section 3), stored byte for byte. */
  body: Uint8Array<ArrayBuffer>;
  bodyHash: string;
  index: IndexColumns;
  subjects: SubjectRef[];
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

export interface DataKey {
  kid: string;
  key: CryptoKey;
}

export type TenantKeyScope = 'secret-hmac';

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
  getOrCreateSubjectKey(tx: Tx | null, tenantId: string, subjectId: string): Promise<DataKey>;
  createEntryKey(tx: Tx | null, tenantId: string): Promise<DataKey>;
  getOrCreateTenantKey(tx: Tx | null, tenantId: string, scope: TenantKeyScope): Promise<DataKey>;
  getKey(tenantId: string, kid: string): Promise<DataKey | null>;
  destroy(tenantId: string, kids: string[]): Promise<void>;
}

/**
 * Where entries are stored. Every adapter must pass `describeAdapterConformance` from
 * `auditeur/adapter-tests`, and must refuse what it cannot do instead of faking it.
 */
export interface DatabaseAdapter<Tx = unknown> {
  readonly capabilities: AdapterCapabilities;
  /** Inserts all rows or none. With `tx`, inside the app's transaction. */
  insert(tx: Tx | null, rows: NewEntry[]): Promise<InsertResult[]>;
  getById(tenantId: string, id: string): Promise<StoredEntry | null>;
  scan(tenantId: string, options: ScanOptions): Promise<StoredEntry[]>;
  /** Assigns sequences and seal hashes to the tenant's unsealed entries, oldest first. */
  seal(tenantId: string, options: SealOptions): Promise<SealResult>;
  /** A key store kept in the same database, used when the app passes `keys: { kek }`. */
  keyStore?(kek: KeyEncryptionKey): KeyStore<Tx>;
}
