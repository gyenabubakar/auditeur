import { decryptValue, isEncryptedValue } from './crypto.ts';
import { setOwn } from './data.ts';
import { AuditError } from './errors.ts';
import { jsonPointer } from './events/index.ts';
import { FORMAT_VERSION } from './seal-hash.ts';
import type { DataKey, KeyStore, StoredEntry } from './adapter.ts';
import type { Json } from './canonicalize.ts';
import type { AuditEntry } from './types.ts';

interface DecodeState {
  tenantId: string;
  eventId: string;
  keyStore: KeyStore<unknown>;
  tx: unknown;
  keys: Map<string, Promise<DataKey | null>>;
}

/**
 * Turns a stored row back into the entry readers see: encrypted values are decrypted, and a
 * value whose key was destroyed reads as `null` (spec section 4.1).
 */
export async function decodeEntry(
  stored: StoredEntry,
  keyStore: KeyStore<unknown>,
  tx: unknown = null,
): Promise<AuditEntry> {
  const body = JSON.parse(new TextDecoder().decode(stored.body)) as Record<string, Json>;

  if (body.format !== FORMAT_VERSION) {
    throw new AuditError(
      `Entry ${stored.id} has format ${String(body.format)}, which this version cannot read`,
    );
  }

  const state: DecodeState = {
    tenantId: stored.tenantId,
    eventId: stored.id,
    keyStore,
    tx,
    keys: new Map(),
  };

  const { format: _format, ...rest } = (await decodeValue(body, [], state)) as Record<string, Json>;

  return {
    ...(rest as unknown as AuditEntry),
    occurredAt: (body.occurredAt as string | null) ?? stored.recordedAt,
    recordedAt: stored.recordedAt,
    seal: stored.seal,
  };
}

async function decodeValue(value: Json, keys: string[], state: DecodeState): Promise<Json> {
  if (isEncryptedValue(value)) {
    const key = await keyFor(value.$enc.kid, state);

    if (key === null) return null;

    const context = { tenantId: state.tenantId, eventId: state.eventId, path: jsonPointer(keys) };
    let plain: Json;

    try {
      plain = await decryptValue(key, value, context);
    } catch {
      throw new AuditError(
        `Entry ${state.eventId}: the value at ${context.path} failed to decrypt`,
      );
    }

    // A marker on a parent object can cover values that were encrypted on their own.
    return decodeValue(plain, keys, state);
  }

  if (Array.isArray(value)) {
    return Promise.all(
      value.map((item, index) => decodeValue(item, [...keys, String(index)], state)),
    );
  }

  if (typeof value === 'object' && value !== null) {
    const out: Record<string, Json> = {};

    for (const [key, item] of Object.entries(value)) {
      setOwn(out, key, await decodeValue(item, [...keys, key], state));
    }

    return out;
  }

  return value;
}

function keyFor(kid: string, state: DecodeState): Promise<DataKey | null> {
  let key = state.keys.get(kid);

  if (key === undefined) {
    key = state.keyStore.getKey(state.tenantId, kid, state.tx);
    state.keys.set(kid, key);
  }

  return key;
}
