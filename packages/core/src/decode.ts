import { decryptValue, isEncryptedValue } from './crypto.ts';
import { setOwn } from './data.ts';
import { AuditError } from './errors.ts';
import { jsonPointer } from './events/index.ts';
import { FORMAT_VERSION } from './seal-hash.ts';
import type { DataKey, KeyStore, StoredEntry } from './adapter.ts';
import type { Json } from './canonicalize.ts';
import type { AuditEntry } from './types.ts';

/** What a hidden value reads as: not shown to this reader, or its key was destroyed. */
export interface Redacted {
  $redacted: 'pii' | 'sensitive' | 'erased';
}

/** What a reader may see decrypted. Masked values read as `Redacted`. */
export interface DecodePermission {
  /** `{ only }`: decrypts values under these keys only, as a subject export does. */
  pii: 'decrypt' | 'mask' | { only: ReadonlySet<string> };
  sensitive: 'decrypt' | 'mask';
}

export interface DecodeOptions {
  /** With it, keys created in that transaction and not committed yet are found too. */
  tx?: unknown;
  /**
   * With it, masked and erased values read as `Redacted`. Without it, everything is decrypted
   * and an erased value reads as `null` (spec section 4.1).
   */
  permission?: DecodePermission;
}

interface DecodeState extends DecodeOptions {
  tenantId: string;
  eventId: string;
  keyStore: KeyStore<unknown>;
  keys: Map<string, Promise<DataKey | null>>;
}

/** Subject keys hold personal data; entry keys hold the entry's `sensitive()` values. */
function kindOf(kid: string): 'pii' | 'sensitive' {
  return kid.startsWith('sk_') ? 'pii' : 'sensitive';
}

/**
 * Turns a stored row back into the entry readers see: encrypted values are decrypted, and a
 * value whose key was destroyed reads as `null` (spec section 4.1), or as `Redacted`.
 */
export async function decodeEntry(
  stored: StoredEntry,
  keyStore: KeyStore<unknown>,
  options: DecodeOptions = {},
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
    ...options,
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
    const kind = kindOf(value.$enc.kid);
    const rule = state.permission?.[kind];

    if (rule === 'mask' || (typeof rule === 'object' && !rule.only.has(value.$enc.kid))) {
      return { $redacted: kind };
    }

    const key = await keyFor(value.$enc.kid, state);

    if (key === null) return state.permission === undefined ? null : { $redacted: 'erased' };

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
