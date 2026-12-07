import { createDataKey, unwrapDataKey } from '~/crypto.ts';
import { ulid } from '~/ulid.ts';
import type { DataKey, KeyEncryptionKey, KeySet, KeyStore, TenantKeyScope } from '~/adapter.ts';
import type { DataKeyKind } from '~/crypto.ts';
import { MemoryTx, waitFor } from './tx.ts';

type KeyScope = 'subject' | 'entry' | TenantKeyScope;

/** A key a tenant has one of per name: per subject, or per scope for tenant keys. */
interface NamedKey {
  tenantId: string;
  scope: KeyScope;
  name: string;
}

interface NamedEntry {
  key: Promise<DataKey>;
  /** The memory transaction that created it, or `null` when made outside one. */
  tx: MemoryTx | null;
}

interface StoredKey {
  tenantId: string;
  kid: string;
  scope: KeyScope;
  kekId: string;
  /** `null` once destroyed. */
  wrapped: Uint8Array<ArrayBuffer> | null;
}

const KID_PREFIX: Record<KeyScope, string> = {
  subject: 'sk',
  entry: 'ek',
  'secret-hmac': 'hk',
  index: 'ik',
};

/**
 * Keeps data keys in memory, wrapped with the KEK, as a database store would. A key created
 * in a memory adapter transaction is dropped if that transaction rolls back.
 */
export function memoryKeyStore(kek: KeyEncryptionKey): KeyStore<unknown> {
  const keys = new Map<string, StoredKey>();
  const named = new Map<string, NamedEntry>();
  const unwrapped = new Map<string, Promise<DataKey | null>>();

  async function create(tx: unknown, tenantId: string, scope: KeyScope): Promise<DataKey> {
    const kid = `${KID_PREFIX[scope]}_${ulid()}`;
    const created = await createDataKey(kek, kindOf(scope));
    const id = storeKey(tenantId, kid);

    keys.set(id, { tenantId, kid, scope, kekId: kek.id, wrapped: created.wrapped });

    if (tx instanceof MemoryTx) {
      tx.onRollback.push(() => {
        keys.delete(id);
        unwrapped.delete(id);
      });
    }

    return { kid, key: created.key };
  }

  async function getOrCreate(tx: unknown, wanted: NamedKey): Promise<DataKey> {
    const id = `${wanted.tenantId}\u0000${wanted.scope}\u0000${wanted.name}`;
    const own = tx instanceof MemoryTx ? tx : null;

    for (;;) {
      const found = named.get(id);

      if (found === undefined) break;

      if (found.tx === null || found.tx === own || found.tx.state === 'committed') return found.key;

      // Created by a transaction still open: wait for it, as Postgres makes a second
      // creator wait on the unique index. If it rolls back, its key is gone.
      await waitFor(own, [found.tx], found.tx.finished);
    }

    const fresh: NamedEntry = { key: create(own, wanted.tenantId, wanted.scope), tx: own };

    named.set(id, fresh);
    fresh.key.catch(() => named.delete(id));

    own?.onRollback.push(() => {
      if (named.get(id) === fresh) named.delete(id);
    });

    return fresh.key;
  }

  return {
    async keysFor(tx, tenantId, request): Promise<KeySet> {
      const subjects = await Promise.all(
        request.subjects.map(
          async (subject) =>
            [
              subject,
              await getOrCreate(tx, { tenantId, scope: 'subject', name: subject }),
            ] as const,
        ),
      );
      const tenant = await Promise.all(
        request.tenant.map(
          async (scope) => [scope, await getOrCreate(tx, { tenantId, scope, name: '' })] as const,
        ),
      );

      return {
        subjects: new Map(subjects),
        tenant: new Map(tenant),
        entry: request.entry ? await create(tx, tenantId, 'entry') : null,
      };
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
        const stored = keys.get(storeKey(tenantId, kid));

        if (stored !== undefined) stored.wrapped = null;

        unwrapped.delete(storeKey(tenantId, kid));
      }

      for (const [id, entry] of named) {
        if (id.startsWith(`${tenantId}\u0000`) && kids.includes((await entry.key).kid)) {
          named.delete(id);
        }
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
