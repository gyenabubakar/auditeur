import { createDataKey, unwrapDataKey } from '../crypto.ts';
import { ulid } from '../ulid.ts';
import type { DataKey, KeyEncryptionKey, KeyStore, TenantKeyScope } from '../adapter.ts';
import type { DataKeyKind } from '../crypto.ts';

type KeyScope = 'subject' | 'entry' | TenantKeyScope;

interface StoredKey {
  tenantId: string;
  kid: string;
  scope: KeyScope;
  kekId: string;
  /** `null` once destroyed. */
  wrapped: Uint8Array<ArrayBuffer> | null;
}

const KID_PREFIX: Record<KeyScope, string> = { subject: 'sk', entry: 'ek', 'secret-hmac': 'hk' };

/**
 * Keeps data keys in memory, wrapped with the KEK, as a database store would. It ignores
 * `tx`: a key created in a transaction that rolls back is kept, which is harmless.
 */
export function memoryKeyStore(kek: KeyEncryptionKey): KeyStore<unknown> {
  const keys = new Map<string, StoredKey>();
  const named = new Map<string, Promise<DataKey>>();
  const unwrapped = new Map<string, Promise<DataKey | null>>();

  async function create(tenantId: string, scope: KeyScope): Promise<DataKey> {
    const kid = `${KID_PREFIX[scope]}_${ulid()}`;
    const created = await createDataKey(kek, kindOf(scope));

    keys.set(storeKey(tenantId, kid), {
      tenantId,
      kid,
      scope,
      kekId: kek.id,
      wrapped: created.wrapped,
    });

    return { kid, key: created.key };
  }

  function getOrCreate(tenantId: string, scope: KeyScope, name: string): Promise<DataKey> {
    const id = `${tenantId}\u0000${scope}\u0000${name}`;
    let key = named.get(id);

    if (key === undefined) {
      key = create(tenantId, scope);
      named.set(id, key);
      key.catch(() => named.delete(id));
    }

    return key;
  }

  return {
    getOrCreateSubjectKey: (_tx, tenantId, subjectId) =>
      getOrCreate(tenantId, 'subject', subjectId),
    getOrCreateTenantKey: (_tx, tenantId, scope) => getOrCreate(tenantId, scope, ''),
    createEntryKey: (_tx, tenantId) => create(tenantId, 'entry'),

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
        const stored = keys.get(storeKey(tenantId, kid));

        if (stored !== undefined) stored.wrapped = null;

        unwrapped.delete(storeKey(tenantId, kid));
      }

      for (const [id, key] of named) {
        if (id.startsWith(`${tenantId}\u0000`) && kids.includes((await key).kid)) named.delete(id);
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
  return scope === 'secret-hmac' ? 'hmac' : 'aes-gcm';
}

function storeKey(tenantId: string, kid: string): string {
  return `${tenantId}\u0000${kid}`;
}
