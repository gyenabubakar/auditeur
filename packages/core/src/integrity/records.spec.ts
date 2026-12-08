import { describe, expect, it } from 'vitest';
import { utf8 } from '~/encoding.ts';
import type { DatabaseAdapter, ErasureCertificate, PurgeRecord } from '~/adapter.ts';
// oxlint-disable-next-line no-restricted-imports -- the shared vectors live in the repo's spec/
import erasure from '../../../../spec/vectors/erasure-v1.json' with { type: 'json' };
// oxlint-disable-next-line no-restricted-imports -- the shared vectors live in the repo's spec/
import purge from '../../../../spec/vectors/purge-v1.json' with { type: 'json' };
import {
  certificateSignatureValid,
  certifyErasures,
  purgeSignatureValid,
  signPurge,
} from './records.ts';
import { importSigningKey, importVerifyingKey, verifyBytes } from './signing.ts';

describe('purge record vector (spec/vectors/purge-v1.json)', () => {
  it('signs to the same bytes, over the payload text', async () => {
    const record = purge.record as PurgeRecord;
    const { signature: _signature, keyId, ...unsigned } = record;
    const verifier = await importVerifyingKey(keyId, purge.publicKey);

    expect(await signPurge(await importSigningKey(keyId, purge.privateKey), unsigned)).toEqual(
      record,
    );
    expect(await verifyBytes(verifier, record.signature, utf8(purge.payload))).toBe(true);
    expect(await purgeSignatureValid(verifier, record)).toBe(true);
    expect(await purgeSignatureValid(verifier, { ...record, count: 6 })).toBe(false);
  });
});

describe('erasure certificate vector (spec/vectors/erasure-v1.json)', () => {
  it('is what the sealer signs for the receipt', async () => {
    const key = await importSigningKey(erasure.certificate.keyId, erasure.privateKey);
    let made: ErasureCertificate | undefined;
    const db = {
      uncertifiedErasures: async () => [{ receipt: erasure.receipt, sequence: erasure.sequence }],
      insertCertificate: async (certificate: ErasureCertificate) => {
        made = certificate;
      },
    } as unknown as DatabaseAdapter<unknown>;

    await certifyErasures(db, key, 1);

    expect(made).toEqual(erasure.certificate);
    expect(
      await certificateSignatureValid(
        await importVerifyingKey(key.keyId, erasure.publicKey),
        erasure.certificate,
      ),
    ).toBe(true);
  });
});
