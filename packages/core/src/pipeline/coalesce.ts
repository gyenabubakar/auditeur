import { canonicalize } from '~/canonicalize.ts';
import { encryptValue, hmacHex } from '~/crypto.ts';
import type { DatabaseAdapter, KeyStore } from '~/adapter.ts';
import type { Json } from '~/canonicalize.ts';
import type { Prepared } from './types.ts';

export interface CoalesceRequest {
  /** The transaction the keys and the counter are in: `null` with split storage. */
  tx: unknown;
  prepared: Prepared;
  store: KeyStore<unknown>;
}

/**
 * For a coalescing event: counts the entry in its key's window, and says whether the window
 * is past its limit, so the entry is held back. Counted in the write's transaction, except
 * with split storage, where the counter is in the remote store.
 */
export async function heldBack(
  db: DatabaseAdapter<unknown>,
  request: CoalesceRequest,
): Promise<boolean> {
  const p = request.prepared;
  const coalesce = p.event.options.coalesce;

  if (coalesce === null) return false;

  // A value that is not there, such as `e.affectedUser?.id`, counts as null.
  const keyValues = coalesce
    .key({
      actor: p.actor,
      affectedUser: p.affectedUser,
      target: p.target,
      origin: p.origin,
      requestId: p.requestId,
      metadata: p.metadata,
    })
    .map((value) => (value === undefined ? null : value)) as unknown as Json;
  const keyJson = canonicalize(keyValues);
  const keys = await request.store.keysFor(request.tx, p.tenantId, {
    subjects: [],
    tenant: ['secret-hmac', 'config'],
    entry: false,
  });
  const keyHash = await hmacHex(keys.tenant.get('secret-hmac')!, keyJson);

  const start = Math.floor(Date.now() / coalesce.windowMs) * coalesce.windowMs;
  // The key can hold an IP or an id: the window row keeps it encrypted until the summary.
  const sealedKey = await encryptValue(keys.tenant.get('config')!, keyValues, {
    tenantId: p.tenantId,
    eventId: keyHash,
    path: '/coalesce',
  });
  const count = await db.coalesce(request.tx, {
    tenantId: p.tenantId,
    action: p.event.action,
    keyHash,
    key: JSON.stringify(sealedKey),
    windowStart: new Date(start).toISOString(),
    windowEnd: new Date(start + coalesce.windowMs).toISOString(),
  });

  return count > coalesce.after;
}
