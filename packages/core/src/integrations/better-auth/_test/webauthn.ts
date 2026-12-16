/**
 * A software passkey for tests: it answers better-auth's passkey challenges as a phone or a
 * security key would, with a P-256 key and the `none` attestation.
 */
export async function softPasskey(origin: string) {
  const rpId = new URL(origin).hostname;
  const keys = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, [
    'sign',
    'verify',
  ]);
  const jwk = await crypto.subtle.exportKey('jwk', keys.publicKey);
  const credentialId = crypto.getRandomValues(new Uint8Array(16));
  const id = base64url(credentialId);

  const rpIdHash = new Uint8Array(await crypto.subtle.digest('SHA-256', utf8(rpId)));
  let counter = 0;

  function clientData(type: string, challenge: string): Uint8Array<ArrayBuffer> {
    return utf8(JSON.stringify({ type, challenge, origin, crossOrigin: false }));
  }

  return {
    /** The answer to `/passkey/generate-register-options`. */
    register(challenge: string) {
      const publicKey = new Map<number, unknown>([
        [1, 2],
        [3, -7],
        [-1, 1],
        [-2, fromBase64url(jwk.x!)],
        [-3, fromBase64url(jwk.y!)],
      ]);
      const authData = concat(
        rpIdHash,
        Uint8Array.of(0x45),
        uint32(counter),
        new Uint8Array(16),
        Uint8Array.of(0, credentialId.length),
        credentialId,
        cbor(publicKey),
      );
      const attestation = new Map<string, unknown>([
        ['fmt', 'none'],
        ['attStmt', new Map()],
        ['authData', authData],
      ]);

      return {
        id,
        rawId: id,
        type: 'public-key',
        response: {
          clientDataJSON: base64url(clientData('webauthn.create', challenge)),
          attestationObject: base64url(cbor(attestation)),
          transports: ['internal'],
        },
        clientExtensionResults: {},
      };
    },
    /** The answer to `/passkey/generate-authenticate-options`. */
    async authenticate(challenge: string) {
      counter += 1;

      const data = clientData('webauthn.get', challenge);
      const authData = concat(rpIdHash, Uint8Array.of(0x05), uint32(counter));
      const signed = concat(authData, new Uint8Array(await crypto.subtle.digest('SHA-256', data)));
      const raw = new Uint8Array(
        await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, keys.privateKey, signed),
      );

      return {
        id,
        rawId: id,
        type: 'public-key',
        response: {
          clientDataJSON: base64url(data),
          authenticatorData: base64url(authData),
          signature: base64url(der(raw)),
        },
        clientExtensionResults: {},
      };
    },
  };
}

/** The CBOR WebAuthn needs: whole numbers, bytes, text and maps. */
function cbor(value: unknown): Uint8Array {
  if (typeof value === 'number') return value >= 0 ? head(0, value) : head(1, -1 - value);

  if (value instanceof Uint8Array) return concat(head(2, value.length), value);

  if (typeof value === 'string') {
    const bytes = utf8(value);

    return concat(head(3, bytes.length), bytes);
  }

  const map = value as Map<unknown, unknown>;

  return concat(head(5, map.size), ...[...map].flatMap(([key, item]) => [cbor(key), cbor(item)]));
}

function head(major: number, length: number): Uint8Array {
  if (length < 24) return Uint8Array.of((major << 5) | length);

  if (length < 256) return Uint8Array.of((major << 5) | 24, length);

  return Uint8Array.of((major << 5) | 25, length >> 8, length & 255);
}

/** WebCrypto signs as `r || s`; WebAuthn wants an ASN.1 DER sequence. */
function der(raw: Uint8Array): Uint8Array {
  function integer(part: Uint8Array): Uint8Array {
    let start = 0;

    while (start < part.length - 1 && part[start] === 0) start += 1;

    const trimmed = part.slice(start);
    const value = trimmed[0]! >= 0x80 ? concat(Uint8Array.of(0), trimmed) : trimmed;

    return concat(Uint8Array.of(0x02, value.length), value);
  }

  const body = concat(integer(raw.slice(0, 32)), integer(raw.slice(32)));

  return concat(Uint8Array.of(0x30, body.length), body);
}

function uint32(value: number): Uint8Array {
  return Uint8Array.of(value >>> 24, (value >>> 16) & 255, (value >>> 8) & 255, value & 255);
}

function concat(...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;

  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }

  return out;
}

function utf8(text: string): Uint8Array<ArrayBuffer> {
  return new TextEncoder().encode(text);
}

function base64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '');
}

function fromBase64url(text: string): Uint8Array {
  const binary = atob(text.replaceAll('-', '+').replaceAll('_', '/'));

  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}
