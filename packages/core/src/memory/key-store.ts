import { createDataKey, rewrapDataKey, unwrapDataKey } from '~/crypto.ts';
import { AuditConfigError } from '~/errors.ts';
import { ulid } from '~/ulid.ts';
import type {
  DataKey,
  KeyEncryptionKey,
  KeySet,
  KeyStore,
  RewrapBatch,
  TenantKeyScope,
} from '~/adapter.ts';
import type { DataKeyKind } from '~/crypto.ts';
import { MemoryTx, waitFor } from './tx.ts';

type KeyScope = 'subject' | 'entry' | TenantKeyScope;

/** Which key: a tenant's key of a scope, a subject's key, or an entry's own key. */
interface KeyOwner {
  tenantId: string;
  scope: KeyScope;
  /** The subject id, the entry id, or `''` for a tenant key. */
  owner: string;
}

interface NamedEntry {
  key: Promise<DataKey>;
  /** The memory transaction that created it, or `null` when made outside one. */
  tx: MemoryTx | null;
}

interface StoredKey extends KeyOwner {
  kid: string;
  kekId: string;
  /** `null` once destroyed. */
  wrapped: Uint8Array<ArrayBuffer> | null;
}

/** What the memory adapter's erase, redact and purge do to the keys, in their transaction. */
export interface MemoryKeyStore extends KeyStore<unknown> {
  /** Destroys the live keys that `test` picks. Returns their kids. */
  destroyWhere(tenantId: string, test: (key: KeyOwner) => boolean): string[];
  /** Removes the keys that `test` picks, destroyed or not. */
  deleteWhere(tenantId: string, test: (key: KeyOwner) => boolean): void;
  /** The same keys, wrapping new ones with `kek`: another instance's view of this store. */
  using(kek: KeyEncryptionKey, readWith: readonly KeyEncryptionKey[]): MemoryKeyStore;
  rewrap(limit: number, after: string | null): Promise<RewrapBatch>;
}

const KID_PREFIX: Record<KeyScope, string> = {
  subject: 'sk',
  entry: 'ek',
  'secret-hmac': 'hk',
  config: 'ck',
  index: 'ik',
};

/** The keys themselves, shared by every view of one store, as a database table is. */
interface KeyTable {
  keys: Map<string, StoredKey>;
  named: Map<string, NamedEntry>;
  unwrapped: Map<string, Promise<DataKey | null>>;
}

/**
 * Keeps data keys in memory, wrapped with the KEK, as a database store would. A key created
 * in a memory adapter transaction is dropped if that transaction rolls back. `readWith`: other
 * KEKs that keys may still be wrapped with, during a rotation.
 */
export function memoryKeyStore(
  kek: KeyEncryptionKey,
  readWith: readonly KeyEncryptionKey[] = [],
): MemoryKeyStore {
  return viewOf({ keys: new Map(), named: new Map(), unwrapped: new Map() }, kek, readWith);
}

function viewOf(
  table: KeyTable,
  kek: KeyEncryptionKey,
  readWith: readonly KeyEncryptionKey[],
): MemoryKeyStore {
  const { keys, named, unwrapped } = table;
  // This instance's KEKs only: another instance's are not its to use.
  const keks = new Map([kek, ...readWith].map((known) => [known.id, known]));

  async function create(tx: unknown, owner: KeyOwner): Promise<DataKey> {
    const kid = `${KID_PREFIX[owner.scope]}_${ulid()}`;
    const created = await createDataKey(kek, kindOf(owner.scope));
    const id = storeKey(owner.tenantId, kid);

    keys.set(id, { ...owner, kid, kekId: kek.id, wrapped: created.wrapped });

    if (tx instanceof MemoryTx) {
      tx.onRollback.push(() => {
        keys.delete(id);
        unwrapped.delete(id);
      });
    }

    return { kid, key: created.key };
  }

  async function getOrCreate(tx: unknown, wanted: KeyOwner): Promise<DataKey> {
    const id = namedKey(wanted);
    const own = tx instanceof MemoryTx ? tx : null;

    for (;;) {
      const found = named.get(id);

      if (found === undefined) break;

      if (found.tx === null || found.tx === own || found.tx.state === 'committed') {
        const key = await found.key;
        const stored = keys.get(storeKey(wanted.tenantId, key.kid));

        // Shared with other instances: this one must have the key's KEK, as a database read
        // would need it to unwrap.
        if (stored !== undefined) kekOf(stored, keks);

        return key;
      }

      // Created by a transaction still open: wait for it, as Postgres makes a second
      // creator wait on the unique index. If it rolls back, its key is gone.
      await waitFor(own, [found.tx], found.tx.finished);
    }

    const fresh: NamedEntry = { key: create(own, wanted), tx: own };

    named.set(id, fresh);
    fresh.key.catch(() => named.delete(id));

    own?.onRollback.push(() => {
      if (named.get(id) === fresh) named.delete(id);
    });

    return fresh.key;
  }

  /** Stops handing out a live key: the next entry gets a new one. */
  function forget(id: string, stored: StoredKey): void {
    unwrapped.delete(id);

    if (stored.wrapped !== null && stored.scope !== 'entry') named.delete(namedKey(stored));
  }

  function pick(tenantId: string, test: (key: KeyOwner) => boolean): [string, StoredKey][] {
    return [...keys].filter((pair) => pair[1].tenantId === tenantId && test(pair[1]));
  }

  return {
    async keysFor(tx, tenantId, request): Promise<KeySet> {
      const subjects = await Promise.all(
        request.subjects.map(
          async (subject) =>
            [
              subject,
              await getOrCreate(tx, { tenantId, scope: 'subject', owner: subject }),
            ] as const,
        ),
      );
      const tenant = await Promise.all(
        request.tenant.map(
          async (scope) => [scope, await getOrCreate(tx, { tenantId, scope, owner: '' })] as const,
        ),
      );
      let entry: KeySet['entry'] = null;

      if (request.entry) {
        entry = await create(tx, { tenantId, scope: 'entry', owner: request.entryId ?? '' });
      }

      return { subjects: new Map(subjects), tenant: new Map(tenant), entry };
    },

    async getKey(tenantId, kid) {
      const id = storeKey(tenantId, kid);
      const stored = keys.get(id);

      // The cache is shared: check this instance has the key's KEK before using it.
      if (stored !== undefined && stored.wrapped !== null) kekOf(stored, keks);

      let key = unwrapped.get(id);

      if (key === undefined) {
        key = unwrap(keys.get(id), keks);
        unwrapped.set(id, key);
      }

      return key;
    },

    async destroy(tenantId, kids) {
      const destroyed: string[] = [];

      for (const kid of kids) {
        const id = storeKey(tenantId, kid);
        const stored = keys.get(id);

        if (stored === undefined || stored.wrapped === null) continue;

        forget(id, stored);
        stored.wrapped = null;
        destroyed.push(kid);
      }

      return destroyed;
    },

    async subjectKids(tenantId, subjectId) {
      return pick(tenantId, (key) => key.scope === 'subject' && key.owner === subjectId).map(
        (pair) => pair[1].kid,
      );
    },

    destroyWhere(tenantId, test) {
      const destroyed: string[] = [];

      for (const [id, stored] of pick(tenantId, test)) {
        if (stored.wrapped === null) continue;

        forget(id, stored);
        stored.wrapped = null;
        destroyed.push(stored.kid);
      }

      return destroyed;
    },

    using: (current, others) => viewOf(table, current, others),

    async rewrap(limit, after) {
      const counts = new Map<string, number>();
      const ids = [...keys.keys()]
        .filter((id) => after === null || id > after)
        .sort()
        .filter((id) => keys.get(id)!.wrapped !== null && keys.get(id)!.kekId !== kek.id)
        .slice(0, limit);
      const due = ids.map((id) => keys.get(id)!);

      for (const stored of due) {
        const from = kekOf(stored, keks);
        const before = stored.wrapped!;
        const wrapped = await rewrapDataKey({ from, to: kek }, before, kindOf(stored.scope));

        // Destroyed or rewrapped by another run while this one awaited: leave it.
        if (stored.wrapped !== before) continue;

        stored.wrapped = wrapped;
        stored.kekId = kek.id;
        counts.set(stored.tenantId, (counts.get(stored.tenantId) ?? 0) + 1);
      }

      return {
        kekId: kek.id,
        next: ids.length === limit ? ids.at(-1)! : null,
        tenants: Array.from(counts, (pair) => ({ tenantId: pair[0], count: pair[1] })),
      };
    },

    deleteWhere(tenantId, test) {
      for (const [id, stored] of pick(tenantId, test)) {
        forget(id, stored);
        keys.delete(id);
      }
    },
  };
}

async function unwrap(
  stored: StoredKey | undefined,
  keks: ReadonlyMap<string, KeyEncryptionKey>,
): Promise<DataKey | null> {
  if (stored === undefined || stored.wrapped === null) return null;

  return {
    kid: stored.kid,
    key: await unwrapDataKey(kekOf(stored, keks), stored.wrapped, kindOf(stored.scope)),
  };
}

function kekOf(stored: StoredKey, keks: ReadonlyMap<string, KeyEncryptionKey>): KeyEncryptionKey {
  const kek = keks.get(stored.kekId);

  if (kek === undefined) {
    throw new AuditConfigError(
      `Key ${stored.kid} is wrapped with KEK ${stored.kekId}, which this instance was not given`,
    );
  }

  return kek;
}

function kindOf(scope: KeyScope): DataKeyKind {
  return scope === 'secret-hmac' || scope === 'index' ? 'hmac' : 'aes-gcm';
}

function storeKey(tenantId: string, kid: string): string {
  return `${tenantId}\u0000${kid}`;
}

function namedKey(key: KeyOwner): string {
  return `${key.tenantId}\u0000${key.scope}\u0000${key.owner}`;
}
