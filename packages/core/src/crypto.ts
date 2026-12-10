import { canonicalize } from './canonicalize.ts';
import { fromBase64Url, toBase64Url, toHex, utf8 } from './encoding.ts';
import { AuditConfigError } from './errors.ts';
import type { DataKey, KeyEncryptionKey } from './adapter.ts';
import type { Json } from './canonicalize.ts';

/** An encrypted value in the body (spec section 4.1). */
export interface EncryptedValue {
  $enc: { v: 1; alg: 'A256GCM'; kid: string; iv: string; ct: string };
}

/** A masked secret in the body (spec section 4.2). */
export interface MaskedSecret {
  $secret: { v: 1; mask: 'drop' | 'fingerprint' | 'custom'; value: string | null };
}

/** What a ciphertext is bound to: it only decrypts in the same tenant, entry and place. */
export interface EncryptionContext {
  tenantId: string;
  eventId: string;
  /** JSON Pointer of the value in the body, such as `/metadata/note`. */
  path: string;
}

export type DataKeyKind = 'aes-gcm' | 'hmac';

const KEY_ALGORITHMS = {
  'aes-gcm': { algorithm: { name: 'AES-GCM', length: 256 }, usages: ['encrypt', 'decrypt'] },
  hmac: { algorithm: { name: 'HMAC', hash: 'SHA-256', length: 256 }, usages: ['sign'] },
} as const satisfies Record<
  DataKeyKind,
  { algorithm: AesKeyGenParams | HmacKeyGenParams; usages: KeyUsage[] }
>;

/** A new key-encryption key: 32 random bytes in base64url. Keep it out of the database. */
export function generateKek(): string {
  return toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
}

export const DEFAULT_KEK_ID = 'kek_1';

export async function importKek(kek: string, id = DEFAULT_KEK_ID): Promise<KeyEncryptionKey> {
  let bytes: Uint8Array<ArrayBuffer>;

  try {
    bytes = fromBase64Url(kek);
  } catch {
    throw new AuditConfigError('keys.kek must be base64url text');
  }

  if (bytes.length !== 32) {
    throw new AuditConfigError(`keys.kek must be 32 bytes, not ${bytes.length}`);
  }

  const key = await crypto.subtle.importKey('raw', bytes, 'AES-KW', false, [
    'wrapKey',
    'unwrapKey',
  ]);

  return { id, key };
}

/** A new random data key, returned both ready to use and wrapped with the KEK for storage. */
export async function createDataKey(
  kek: KeyEncryptionKey,
  kind: DataKeyKind,
): Promise<{ key: CryptoKey; wrapped: Uint8Array<ArrayBuffer> }> {
  const spec = KEY_ALGORITHMS[kind];
  const fresh = await crypto.subtle.generateKey(spec.algorithm, true, [...spec.usages]);
  const wrapped = new Uint8Array(await crypto.subtle.wrapKey('raw', fresh, kek.key, 'AES-KW'));

  return { key: await unwrapDataKey(kek, wrapped, kind), wrapped };
}

export function unwrapDataKey(
  kek: KeyEncryptionKey,
  wrapped: Uint8Array<ArrayBuffer>,
  kind: DataKeyKind,
): Promise<CryptoKey> {
  const spec = KEY_ALGORITHMS[kind];

  return crypto.subtle.unwrapKey('raw', wrapped, kek.key, 'AES-KW', spec.algorithm, false, [
    ...spec.usages,
  ]);
}

/** The KEK a data key is wrapped with now, and the one to wrap it with. */
export interface Rewrap {
  from: KeyEncryptionKey;
  to: KeyEncryptionKey;
}

/** The same data key, wrapped with `keks.to` in place of `keks.from`, for a KEK rotation. */
export async function rewrapDataKey(
  keks: Rewrap,
  wrapped: Uint8Array<ArrayBuffer>,
  kind: DataKeyKind,
): Promise<Uint8Array<ArrayBuffer>> {
  const { from, to } = keks;
  const spec = KEY_ALGORITHMS[kind];
  // Extractable only here, so it can be wrapped again; it is never returned.
  const key = await crypto.subtle.unwrapKey(
    'raw',
    wrapped,
    from.key,
    'AES-KW',
    spec.algorithm,
    true,
    [...spec.usages],
  );

  return new Uint8Array(await crypto.subtle.wrapKey('raw', key, to.key, 'AES-KW'));
}

function additionalData(context: EncryptionContext, kid: string): Uint8Array<ArrayBuffer> {
  return utf8(
    canonicalize({ tenantId: context.tenantId, eventId: context.eventId, path: context.path, kid }),
  );
}

export async function encryptValue(
  key: DataKey,
  value: Json,
  context: EncryptionContext,
): Promise<EncryptedValue> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: additionalData(context, key.kid) },
    key.key,
    utf8(canonicalize(value)),
  );

  return {
    $enc: {
      v: 1,
      alg: 'A256GCM',
      kid: key.kid,
      iv: toBase64Url(iv),
      ct: toBase64Url(new Uint8Array(ct)),
    },
  };
}

/** Throws if the ciphertext was changed or moved to another tenant, entry or field. */
export async function decryptValue(
  key: DataKey,
  envelope: EncryptedValue,
  context: EncryptionContext,
): Promise<Json> {
  const plain = await crypto.subtle.decrypt(
    {
      name: 'AES-GCM',
      iv: fromBase64Url(envelope.$enc.iv),
      additionalData: additionalData(context, envelope.$enc.kid),
    },
    key.key,
    fromBase64Url(envelope.$enc.ct),
  );

  return JSON.parse(new TextDecoder().decode(plain)) as Json;
}

/** First 8 hex characters of HMAC-SHA-256 over the value's canonical JSON. */
/** HMAC-SHA-256 of text, as lowercase hex. */
export async function hmacHex(key: DataKey, text: string): Promise<string> {
  return toHex(new Uint8Array(await crypto.subtle.sign('HMAC', key.key, utf8(text))));
}

export async function fingerprint(key: DataKey, value: Json): Promise<string> {
  const mac = await crypto.subtle.sign('HMAC', key.key, utf8(canonicalize(value)));

  return toHex(new Uint8Array(mac)).slice(0, 8);
}

/**
 * HMAC-SHA-256 of an email under the tenant's `index` key, as hex. The email is trimmed,
 * NFC-normalized and lowercased first, so `Ada@Example.com ` and `ada@example.com` match.
 */
export async function emailIndex(key: DataKey, email: string): Promise<string> {
  const normalized = email.trim().normalize('NFC').toLowerCase();
  const mac = await crypto.subtle.sign('HMAC', key.key, utf8(normalized));

  return toHex(new Uint8Array(mac));
}

export function isEncryptedValue(value: unknown): value is EncryptedValue {
  return isEnvelope(value, '$enc');
}

function isEnvelope(value: unknown, key: string): boolean {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    Object.keys(value).length === 1 &&
    key in value
  );
}
