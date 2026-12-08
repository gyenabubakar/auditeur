import { AuditConfigError } from '~/errors.ts';
import { importSigningKey, importVerifyingKey } from './signing.ts';
import type { Jwks, SigningKey, VerifyingKey } from './signing.ts';

export interface SigningOptions {
  /**
   * The key that signs new checkpoints, from `generateSigningKey()`. Give it only to the
   * process that runs the sealer: the web app never needs it.
   */
  current?: { keyId: string; privateKey: string };
  /**
   * Every public key ever used, by key id, so old checkpoints still verify after a rotation.
   * The current key's public half is added for you.
   */
  publicKeys?: Record<string, string | JsonWebKey>;
}

export interface Keyring {
  signer: SigningKey | null;
  verifiers: ReadonlyMap<string, VerifyingKey>;
  jwks: Jwks;
}

export async function keyringOf(options: SigningOptions | undefined): Promise<Keyring> {
  const signer =
    options?.current === undefined
      ? null
      : await importSigningKey(options.current.keyId, options.current.privateKey);
  const verifiers = new Map<string, VerifyingKey>();

  for (const [keyId, key] of Object.entries(options?.publicKeys ?? {})) {
    verifiers.set(keyId, await importVerifyingKey(keyId, key));
  }

  if (signer !== null) {
    const listed = verifiers.get(signer.keyId);

    if (listed !== undefined && listed.publicJwk.x !== signer.publicJwk.x) {
      throw new AuditConfigError(
        `signing.publicKeys.${signer.keyId} is not the public half of signing.current`,
      );
    }

    verifiers.set(signer.keyId, await importVerifyingKey(signer.keyId, signer.publicJwk));
  }

  return { signer, verifiers, jwks: { keys: [...verifiers.values()].map((key) => key.publicJwk) } };
}

export function checkSigningOptions(options: SigningOptions | undefined): void {
  if (options === undefined) return;

  if (typeof options !== 'object' || options === null) {
    throw new AuditConfigError('signing must be { current?, publicKeys? }');
  }

  const { current } = options;

  if (
    current !== undefined &&
    (typeof current !== 'object' ||
      current === null ||
      typeof current.keyId !== 'string' ||
      typeof current.privateKey !== 'string')
  ) {
    throw new AuditConfigError('signing.current must be { keyId, privateKey }');
  }
}
