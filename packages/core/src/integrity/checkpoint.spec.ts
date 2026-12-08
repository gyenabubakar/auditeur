import { describe, expect, it } from 'vitest';
// oxlint-disable-next-line no-restricted-imports -- the shared vectors live in the repo's spec/
import vector from '../../../../spec/vectors/checkpoint-v1.json' with { type: 'json' };
import { checkpointPayload, checkpointSignatureValid, signCheckpoint } from './checkpoint.ts';
import { importSigningKey, importVerifyingKey } from './signing.ts';

describe('checkpoint vector (spec/vectors/checkpoint-v1.json)', () => {
  it('builds the same payload and the same signature', async () => {
    const { signature, keyId, ...unsigned } = vector.checkpoint;
    const key = await importSigningKey(keyId, vector.privateKey);

    expect(new TextDecoder().decode(checkpointPayload({ ...unsigned, keyId }))).toBe(
      vector.payload,
    );
    expect(key.publicJwk.x).toBe(vector.publicKey);
    expect(await signCheckpoint(key, unsigned)).toEqual(vector.checkpoint);
    expect(signature).toBe(vector.checkpoint.signature);
  });

  it('verifies with the public key alone, and fails on any changed field', async () => {
    const key = await importVerifyingKey(vector.checkpoint.keyId, vector.publicKey);

    expect(await checkpointSignatureValid(key, vector.checkpoint)).toBe(true);
    expect(await checkpointSignatureValid(key, { ...vector.checkpoint, sequence: 4 })).toBe(false);
    expect(await checkpointSignatureValid(key, { ...vector.checkpoint, signature: 'x!' })).toBe(
      false,
    );
  });
});
