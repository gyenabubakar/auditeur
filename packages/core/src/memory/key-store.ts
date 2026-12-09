import { createDataKey, unwrapDataKey } from '~/crypto.ts';
import { ulid } from '~/ulid.ts';
import type { DataKey, KeyEncryptionKey, KeySet, KeyStore, TenantKeyScope } from '~/adapter.ts';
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
}

const KID_PREFIX: Record<KeyScope, string> = {
  subject: 'sk',
  entry: 'ek',
  'secret-hmac': 'hk',
  config: 'ck',
  index: 'ik',
};

/**
 * Keeps data keys in memory, wrapped with the KEK, as a database store would. A key created
 * in a memory adapter transaction is dropped if that transaction rolls back.
 */
export function memoryKeyStore(kek: KeyEncryptionKey): MemoryKeyStore {
  const keys = new Map<string, StoredKey>();
  const named = new Map<string, NamedEntry>();
  const unwrapped = new Map<string, Promise<DataKey | null>>();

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

      if (found.tx === null || found.tx === own || found.tx.state === 'committed') return found.key;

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

    getKey(tenantId, kid) {
      const id = storeKey(tenantId, kid);
      let key = unwrapped.get(id);

      if (key === undefined) {
        key = unwrap(keys.get(id), kek);
        unwrapped.set(id, key);
      }

      return key;
    },

    async destroy(tenantId, kids) {
      for (const kid of kids) {
        const id = storeKey(tenantId, kid);
        const stored = keys.get(id);

        if (stored === undefined || stored.wrapped === null) continue;

        forget(id, stored);
        stored.wrapped = null;
      }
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
  kek: KeyEncryptionKey,
): Promise<DataKey | null> {
  if (stored === undefined || stored.wrapped === null) return null;

  return { kid: stored.kid, key: await unwrapDataKey(kek, stored.wrapped, kindOf(stored.scope)) };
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
