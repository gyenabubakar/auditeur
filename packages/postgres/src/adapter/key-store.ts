import { AuditConfigError, createDataKey, rewrapDataKey, unwrapDataKey } from 'auditeur';
import type {
  DataKey,
  DataKeyKind,
  KeyEncryptionKey,
  KeyRequest,
  KeySet,
  KeyStore,
  TenantKeyScope,
} from 'auditeur';
import { KEYS } from '~/sql/query-files.ts';
import type { Row, SqlExecutor } from '~/executor.ts';
import type { Names } from '~/sql/names.ts';
import { fromBase64, toBase64 } from './sql.ts';

type KeyScope = 'subject' | 'entry' | TenantKeyScope;

const WRITE_CACHE_SIZE = 10_000;

const KID_PREFIX: Record<KeyScope, string> = {
  subject: 'sk',
  entry: 'ek',
  'secret-hmac': 'hk',
  config: 'ck',
  index: 'ik',
};

export interface SqlKeyStoreOptions {
  /** How long an unwrapped key is kept in memory. Defaults to 60 000 ms. */
  cacheTtlMs?: number;
}

/** The KEK new keys are wrapped with, and others that old keys may still be wrapped with. */
export interface StoreKeks {
  kek: KeyEncryptionKey;
  readWith?: readonly KeyEncryptionKey[];
}

export interface KeyStoreConnection {
  names: Names;
  /** Runs SQL in the given transaction, or outside any when `tx` is `null`. */
  executor(tx: unknown): SqlExecutor;
  /** Resolves once the key table can be used, before the store's first query. Checks on `exec`. */
  ready?(exec: SqlExecutor): Promise<void>;
}

interface Cached {
  key: Promise<DataKey | null>;
  expires: number;
}

interface WantedKey {
  scope: KeyScope;
  subject: string | null;
}

/**
 * Data keys in `auditeur_keys`, wrapped with the KEK (AES-KW). Every write reads the keys it
 * needs from the database, in the app's transaction, so a key never outlives a rollback. Only
 * unwrapped keys are cached, by kid, for `cacheTtlMs`: an erasure reaches other instances'
 * reads within that time.
 */
export function sqlKeyStore(
  db: KeyStoreConnection,
  given: StoreKeks,
  options: SqlKeyStoreOptions = {},
): KeyStore<unknown> {
  const n = db.names;
  const kek = given.kek;
  const keks = new Map([kek, ...(given.readWith ?? [])].map((known) => [known.id, known]));

  /** The KEK a row's key is wrapped with: the current one, or one in `readWith`. */
  function kekFor(row: Row): KeyEncryptionKey {
    const found = keks.get(row.kek_id!);

    if (found === undefined) {
      throw new AuditConfigError(
        `Key ${row.kid} is wrapped with KEK ${row.kek_id}, but this instance has ${[...keks.keys()].join(', ')}`,
      );
    }

    return found;
  }

  const ttl = options.cacheTtlMs ?? 60_000;
  // Reads: committed keys only, for `ttl`.
  const cache = new Map<string, Cached>();
  // Writes: a wrapped key always unwraps to the same key, so this needs no expiry. Each write
  // still reads its keys from the database, so a destroyed or rolled-back key is never used.
  const unwrappedByWrapped = new Map<string, Promise<DataKey | null>>();

  function unwrapForWrite(row: Row): Promise<DataKey | null> {
    const id = `${row.kid}\u0000${row.wrapped}`;
    let key = unwrappedByWrapped.get(id);

    if (key === undefined) {
      if (unwrappedByWrapped.size >= WRITE_CACHE_SIZE) {
        unwrappedByWrapped.delete(unwrappedByWrapped.keys().next().value!);
      }

      key = unwrapRow(row, kekFor);
      unwrappedByWrapped.set(id, key);
      key.catch(() => unwrappedByWrapped.delete(id));
    }

    return key;
  }

  async function executor(tx: unknown): Promise<SqlExecutor> {
    const exec = db.executor(tx);

    await db.ready?.(exec);

    return exec;
  }

  async function keysFor(tx: unknown, tenantId: string, request: KeyRequest): Promise<KeySet> {
    const exec = await executor(tx);
    const entry = request.entry ? await newKey(kek, 'entry') : null;
    const wanted: WantedKey[] = [
      ...request.subjects.map((subject) => ({ scope: 'subject' as const, subject })),
      ...request.tenant.map((scope) => ({ scope, subject: null })),
    ];
    let found: Row[] = [];

    if (wanted.length > 0 || entry !== null) {
      found = await exec.query(KEYS(n, 'for_entry', { wanted: '$4' }), [
        tenantId,
        kek.id,
        JSON.stringify(entry === null ? [] : [{ ...entry.row, event_id: request.entryId ?? null }]),
        JSON.stringify(wanted),
      ]);
    }

    const missing = wanted.filter((want) => !found.some((row) => matches(row, want)));

    if (missing.length > 0) found = [...found, ...(await create(exec, tenantId, missing))];

    return {
      subjects: new Map(
        await Promise.all(
          request.subjects.map(
            async (subject) =>
              [subject, await keyOf(tenantId, found, { scope: 'subject', subject })] as const,
          ),
        ),
      ),
      tenant: new Map(
        await Promise.all(
          request.tenant.map(
            async (scope) =>
              [scope, await keyOf(tenantId, found, { scope, subject: null })] as const,
          ),
        ),
      ),
      entry: entry?.key ?? null,
    };
  }

  /**
   * Creates the missing keys. Another transaction may create one first: its key wins. The
   * tenant's lock is taken first and kept until the transaction ends, so two transactions
   * that create keys in opposite order never wait for each other's uncommitted keys.
   */
  async function create(exec: SqlExecutor, tenantId: string, missing: WantedKey[]): Promise<Row[]> {
    await exec.query(KEYS(n, 'lock'), [JSON.stringify([tenantId])]);

    const found: Row[] = [];
    let wanted = missing;

    // A key another transaction created wins, but an erasure may destroy it before this one
    // reads it: then the key is missing again, and this transaction creates it after all.
    for (let attempt = 0; attempt < 3 && wanted.length > 0; attempt++) {
      const fresh = await Promise.all(
        wanted.map(async (want) => ({ ...(await newKey(kek, want.scope)).row, ...want })),
      );
      const inserted = await exec.query(KEYS(n, 'create'), [
        tenantId,
        kek.id,
        JSON.stringify(fresh),
      ]);
      const lost = wanted.filter((want) => !inserted.some((row) => matches(row, want)));

      found.push(...inserted);

      if (lost.length === 0) break;

      // A new statement sees the keys the other transactions committed while this one waited.
      const winners = await exec.query(KEYS(n, 'live', { wanted: '$2' }), [
        tenantId,
        JSON.stringify(lost),
      ]);

      found.push(...winners);
      wanted = lost.filter((want) => !winners.some((row) => matches(row, want)));
    }

    return found;
  }

  async function keyOf(tenantId: string, rows: Row[], want: WantedKey): Promise<DataKey> {
    const row = rows.find((candidate) => matches(candidate, want));
    const key = row === undefined ? null : await unwrapForWrite(row);

    if (key === null) {
      throw new AuditConfigError(
        `No ${want.scope} key${want.subject === null ? '' : ` for ${want.subject}`} in ${tenantId}`,
      );
    }

    return key;
  }

  return {
    keysFor,

    async getKey(tenantId, kid, tx = null) {
      const id = `${tenantId}\u0000${kid}`;
      const hit = cache.get(id);

      if (hit !== undefined && hit.expires > Date.now()) return hit.key;

      const [row] = await (await executor(tx)).query(KEYS(n, 'get'), [tenantId, kid]);

      // Not cached: a key `tx` sees may yet roll back, and a missing one may yet commit.
      if (row === undefined) return null;

      if (tx !== null) return unwrapForWrite(row);

      const key = unwrapForWrite(row);

      cache.set(id, { key, expires: Date.now() + ttl });
      key.catch(() => cache.delete(id));

      return key;
    },

    async destroy(tenantId, kids) {
      const rows = await (
        await executor(null)
      ).query(KEYS(n, 'destroy'), [tenantId, JSON.stringify(kids)]);

      for (const kid of kids) cache.delete(`${tenantId}\u0000${kid}`);

      return rows.map((row) => row.kid!);
    },

    async subjectKids(tenantId, subjectId) {
      const rows = await (
        await executor(null)
      ).query(KEYS(n, 'subject_kids'), [tenantId, subjectId]);

      return rows.map((row) => row.kid!);
    },

    async rewrap(limit, after) {
      const exec = await executor(null);
      const [fromTenant, fromKid] = after === null ? ['', ''] : (JSON.parse(after) as string[]);
      const due = await exec.query(KEYS(n, 'rewrap_due'), [kek.id, limit, fromTenant, fromKid]);
      const changes = await Promise.all(
        due.map(async (row) => ({
          tenant_id: row.tenant_id,
          kid: row.kid,
          before: row.wrapped,
          after: toBase64(
            await rewrapDataKey(
              { from: kekFor(row), to: kek },
              fromBase64(row.wrapped!),
              kindOf(row.scope as KeyScope),
            ),
          ),
        })),
      );
      let done: Row[] = [];

      if (changes.length > 0) {
        done = await exec.query(KEYS(n, 'rewrap'), [kek.id, JSON.stringify(changes)]);
      }

      const counts = new Map<string, number>();

      for (const row of done) counts.set(row.tenant_id!, (counts.get(row.tenant_id!) ?? 0) + 1);

      const last = due.at(-1);
      let next: string | null = null;

      if (due.length === limit && last !== undefined) {
        next = JSON.stringify([last.tenant_id, last.kid]);
      }

      return {
        kekId: kek.id,
        next,
        tenants: Array.from(counts, (pair) => ({ tenantId: pair[0], count: pair[1] })),
      };
    },
  };
}

function matches(row: Row, want: WantedKey): boolean {
  return row.scope === want.scope && (row.subject_id ?? null) === want.subject;
}

async function newKey(kek: KeyEncryptionKey, scope: KeyScope) {
  const kid = `${KID_PREFIX[scope]}_${crypto.randomUUID().replaceAll('-', '')}`;
  const created = await createDataKey(kek, kindOf(scope));

  return {
    key: { kid, key: created.key } satisfies DataKey,
    row: { kid, wrapped: toBase64(created.wrapped) },
  };
}

async function unwrapRow(
  row: Row,
  kekFor: (row: Row) => KeyEncryptionKey,
): Promise<DataKey | null> {
  if (row.wrapped === null) return null;

  const kek = kekFor(row);
  const scope = row.scope as KeyScope;
  let key: CryptoKey;

  try {
    key = await unwrapDataKey(kek, fromBase64(row.wrapped!), kindOf(scope));
  } catch (error) {
    throw new AuditConfigError(
      `Key ${row.kid} does not unwrap with KEK ${kek.id}: it was wrapped with another key under the same id`,
      { cause: error },
    );
  }

  return { kid: row.kid!, key };
}

function kindOf(scope: KeyScope): DataKeyKind {
  return scope === 'secret-hmac' || scope === 'index' ? 'hmac' : 'aes-gcm';
}
