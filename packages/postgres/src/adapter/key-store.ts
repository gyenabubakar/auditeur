import { AuditConfigError, createDataKey, unwrapDataKey } from 'auditeur';
import type {
  DataKey,
  DataKeyKind,
  KeyEncryptionKey,
  KeyRequest,
  KeySet,
  KeyStore,
  TenantKeyScope,
} from 'auditeur';
import type { Row, SqlExecutor } from '~/executor.ts';
import type { Names } from '~/sql/names.ts';
import { fromBase64, toBase64 } from './sql.ts';

type KeyScope = 'subject' | 'entry' | TenantKeyScope;

const WRITE_CACHE_SIZE = 10_000;

const KID_PREFIX: Record<KeyScope, string> = {
  subject: 'sk',
  entry: 'ek',
  'secret-hmac': 'hk',
  index: 'ik',
};

export interface SqlKeyStoreOptions {
  /** How long an unwrapped key is kept in memory. Defaults to 60 000 ms. */
  cacheTtlMs?: number;
}

export interface KeyStoreConnection {
  names: Names;
  /** Runs SQL in the given transaction, or outside any when `tx` is `null`. */
  executor(tx: unknown): SqlExecutor;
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
  kek: KeyEncryptionKey,
  options: SqlKeyStoreOptions = {},
): KeyStore<unknown> {
  const n = db.names;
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

      key = unwrapRow(row, kek);
      unwrappedByWrapped.set(id, key);
      key.catch(() => unwrappedByWrapped.delete(id));
    }

    return key;
  }

  async function keysFor(tx: unknown, tenantId: string, request: KeyRequest): Promise<KeySet> {
    const exec = db.executor(tx);
    const entry = request.entry ? await newKey(kek, 'entry') : null;
    const wanted: WantedKey[] = [
      ...request.subjects.map((subject) => ({ scope: 'subject' as const, subject })),
      ...request.tenant.map((scope) => ({ scope, subject: null })),
    ];
    let found =
      wanted.length === 0 && entry === null
        ? []
        : await exec.query(
            `with entry_key as (
  insert into ${n.keys} (tenant_id, kid, scope, kek_id, wrapped)
  select $1, x.kid, 'entry', $2, decode(x.wrapped, 'base64')
  from json_to_recordset($3::json) as x(kid text, wrapped text)
)
${liveKeys(n, 4)}`,
            [
              tenantId,
              kek.id,
              JSON.stringify(entry === null ? [] : [entry.row]),
              JSON.stringify(wanted),
            ],
          );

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

  /** Creates the missing keys. Another transaction may create one first: its key wins. */
  async function create(exec: SqlExecutor, tenantId: string, missing: WantedKey[]): Promise<Row[]> {
    const fresh = await Promise.all(
      missing.map(async (want) => ({ ...(await newKey(kek, want.scope)).row, ...want })),
    );
    const inserted = await exec.query(
      `insert into ${n.keys} (tenant_id, kid, scope, subject_id, kek_id, wrapped)
select $1, x.kid, x.scope, x.subject, $2, decode(x.wrapped, 'base64')
from json_to_recordset($3::json) as x(kid text, scope text, subject text, wrapped text)
on conflict do nothing
returning kid, scope, subject_id, kek_id, encode(wrapped, 'base64') as wrapped`,
      [tenantId, kek.id, JSON.stringify(fresh)],
    );
    const lost = missing.filter((want) => !inserted.some((row) => matches(row, want)));

    if (lost.length === 0) return inserted;

    // A new statement sees the keys the other transactions committed while this one waited.
    const winners = await exec.query(liveKeys(n, 2), [tenantId, JSON.stringify(lost)]);

    return [...inserted, ...winners];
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

    async getKey(tenantId, kid) {
      const id = `${tenantId}\u0000${kid}`;
      const hit = cache.get(id);

      if (hit !== undefined && hit.expires > Date.now()) return hit.key;

      const [row] = await db.executor(null).query(
        `select kid, scope, subject_id, kek_id, encode(wrapped, 'base64') as wrapped
from ${n.keys} where tenant_id = $1 and kid = $2 and wrapped is not null`,
        [tenantId, kid],
      );

      const key = row === undefined ? Promise.resolve(null) : unwrapForWrite(row);

      cache.set(id, { key, expires: Date.now() + ttl });
      key.catch(() => cache.delete(id));

      return key;
    },

    async destroy(tenantId, kids) {
      await db.executor(null).query(
        `update ${n.keys} set wrapped = null, destroyed_at = clock_timestamp()
where tenant_id = $1 and kid in (select json_array_elements_text($2::json)) and wrapped is not null`,
        [tenantId, JSON.stringify(kids)],
      );

      for (const kid of kids) cache.delete(`${tenantId}\u0000${kid}`);
    },
  };
}

/** The live keys of tenant `$1` that match the parameter `wanted`, a JSON list of `{ scope, subject }`. */
function liveKeys(n: Names, wanted: number): string {
  return `select k.kid, k.scope, k.subject_id, k.kek_id, encode(k.wrapped, 'base64') as wrapped
from ${n.keys} k
join json_to_recordset($${wanted}::json) as w(scope text, subject text)
  on k.scope = w.scope and k.subject_id is not distinct from w.subject
where k.tenant_id = $1 and k.destroyed_at is null`;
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

async function unwrapRow(row: Row, kek: KeyEncryptionKey): Promise<DataKey | null> {
  if (row.wrapped === null) return null;

  if (row.kek_id !== kek.id) {
    throw new AuditConfigError(
      `Key ${row.kid} is wrapped with KEK ${row.kek_id}, but this instance has ${kek.id}`,
    );
  }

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
