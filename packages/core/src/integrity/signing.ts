import { fromBase64Url, toBase64Url } from '~/encoding.ts';
import { AuditConfigError } from '~/errors.ts';

const ED25519 = { name: 'Ed25519' } as const;
const KEY_ID = /^[A-Za-z0-9_.-]{1,64}$/;

/** A public signing key as JWK (RFC 8037), the form `publicKeys()` publishes. */
export interface PublicJwk {
  kty: 'OKP';
  crv: 'Ed25519';
  /** The 32-byte public key, base64url. */
  x: string;
  kid: string;
  alg: 'EdDSA';
  use: 'sig';
}

export interface Jwks {
  keys: PublicJwk[];
}

/** The key that signs checkpoints. Only the process that runs the sealer should have it. */
export interface SigningKey {
  keyId: string;
  privateKey: CryptoKey;
  publicJwk: PublicJwk;
}

export interface VerifyingKey {
  keyId: string;
  publicKey: CryptoKey;
  publicJwk: PublicJwk;
}

/** A new Ed25519 private key, as PKCS#8 in base64url. Keep it in a secret manager. */
export async function generateSigningKey(): Promise<string> {
  const pair = (await crypto.subtle.generateKey(ED25519, true, [
    'sign',
    'verify',
  ])) as CryptoKeyPair;

  return toBase64Url(new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey)));
}

export async function importSigningKey(keyId: string, privateKey: string): Promise<SigningKey> {
  checkKeyId(keyId);

  let key: CryptoKey;

  try {
    key = await crypto.subtle.importKey('pkcs8', fromBase64Url(privateKey), ED25519, true, [
      'sign',
    ]);
  } catch {
    throw new AuditConfigError(
      `signing.current.privateKey for ${keyId} is not an Ed25519 key from generateSigningKey()`,
    );
  }

  const { x } = (await crypto.subtle.exportKey('jwk', key)) as JsonWebKey;
  // The private key is exportable only to read its public half; sign with a copy that is not.
  const privateKeyCopy = await crypto.subtle.importKey(
    'pkcs8',
    fromBase64Url(privateKey),
    ED25519,
    false,
    ['sign'],
  );

  return { keyId, privateKey: privateKeyCopy, publicJwk: publicJwk(keyId, x!) };
}

/**
 * A public key from config: its base64url form (the JWK's `x`), or the JWK itself.
 */
export async function importVerifyingKey(
  keyId: string,
  key: string | JsonWebKey,
): Promise<VerifyingKey> {
  checkKeyId(keyId);

  const x = typeof key === 'string' ? key : key.x;

  if (
    typeof x !== 'string' ||
    (typeof key === 'object' && (key.kty !== 'OKP' || key.crv !== 'Ed25519'))
  ) {
    throw new AuditConfigError(`The public key ${keyId} is not an Ed25519 key`);
  }

  try {
    if (fromBase64Url(x).length !== 32) throw new TypeError('length');

    const publicKey = await crypto.subtle.importKey(
      'jwk',
      { kty: 'OKP', crv: 'Ed25519', x },
      ED25519,
      true,
      ['verify'],
    );

    return { keyId, publicKey, publicJwk: publicJwk(keyId, x) };
  } catch {
    throw new AuditConfigError(`The public key ${keyId} is not a 32-byte Ed25519 key in base64url`);
  }
}

export async function signBytes(key: SigningKey, bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  return toBase64Url(new Uint8Array(await crypto.subtle.sign(ED25519, key.privateKey, bytes)));
}

/** `false` for a wrong signature, and for one that is not even base64url. */
export async function verifyBytes(
  key: VerifyingKey,
  signature: string,
  bytes: Uint8Array<ArrayBuffer>,
): Promise<boolean> {
  let raw: Uint8Array<ArrayBuffer>;

  try {
    raw = fromBase64Url(signature);
  } catch {
    return false;
  }

  return crypto.subtle.verify(ED25519, key.publicKey, raw, bytes);
}

function publicJwk(kid: string, x: string): PublicJwk {
  return { kty: 'OKP', crv: 'Ed25519', x, kid, alg: 'EdDSA', use: 'sig' };
}

function checkKeyId(keyId: string): void {
  if (typeof keyId !== 'string' || !KEY_ID.test(keyId)) {
    throw new AuditConfigError(
      `A signing key id must be 1 to 64 letters, digits, "_", "." or "-", not ${JSON.stringify(keyId)}`,
    );
  }
}
