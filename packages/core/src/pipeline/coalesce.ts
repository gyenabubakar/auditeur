import { canonicalize } from '~/canonicalize.ts';
import { hmacHex } from '~/crypto.ts';
import type { DatabaseAdapter, KeyStore } from '~/adapter.ts';
import type { Json } from '~/canonicalize.ts';
import type { Prepared } from './types.ts';

export interface CoalesceRequest {
  /** The write's transaction, which the keys and the counter are in. */
  tx: unknown;
  prepared: Prepared;
  store: KeyStore<unknown>;
}

/**
 * For a coalescing event: counts the entry in its key's window, and says whether the window
 * is past its limit, so the entry is held back. Counted in the write's transaction, in the app's
 * database: a write that rolls back is not counted.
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
  const keys = await request.store.keysFor(request.tx, p.tenantId, {
    subjects: [],
    tenant: ['secret-hmac'],
    entry: false,
  });
  // Only a keyed hash is kept, never the key: it can hold an email or an IP, and nothing that
  // outlives the window could be reached by erasing that person.
  const keyHash = await hmacHex(keys.tenant.get('secret-hmac')!, canonicalize(keyValues));

  const start = Math.floor(Date.now() / coalesce.windowMs) * coalesce.windowMs;
  const count = await db.coalesce(request.tx, {
    tenantId: p.tenantId,
    action: p.event.action,
    keyHash,
    windowStart: new Date(start).toISOString(),
    windowEnd: new Date(start + coalesce.windowMs).toISOString(),
    after: coalesce.after,
  });

  return count > coalesce.after;
}
