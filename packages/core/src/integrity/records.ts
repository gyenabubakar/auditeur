import { canonicalize } from '~/canonicalize.ts';
import { utf8 } from '~/encoding.ts';
import type {
  DatabaseAdapter,
  ErasureCertificate,
  ErasureReceipt,
  PurgeRecord,
} from '~/adapter.ts';
import { signBytes, verifyBytes } from './signing.ts';
import type { SigningKey, VerifyingKey } from './signing.ts';

/** What a purge record's signature covers (spec section 11). */
function purgePayload(record: Omit<PurgeRecord, 'signature'>): Uint8Array<ArrayBuffer> {
  return utf8(
    canonicalize({
      kind: 'auditeur.purge',
      v: 1,
      tenantId: record.tenantId,
      purgeId: record.purgeId,
      tier: record.tier,
      before: record.before,
      ranges: record.ranges,
      count: record.count,
      createdAt: record.createdAt,
      keyId: record.keyId,
    }),
  );
}

export async function signPurge(
  key: SigningKey,
  unsigned: Omit<PurgeRecord, 'signature' | 'keyId'>,
): Promise<PurgeRecord> {
  const body = { ...unsigned, keyId: key.keyId };

  return { ...body, signature: await signBytes(key, purgePayload(body)) };
}

export function purgeSignatureValid(key: VerifyingKey, record: PurgeRecord): Promise<boolean> {
  return verifyBytes(key, record.signature, purgePayload(record));
}

interface SignedPosition {
  sequence: number;
  keyId: string;
}

/** The erasure certificate's payload (spec section 12), as canonical JSON text. */
function erasurePayload(receipt: ErasureReceipt, signed: SignedPosition): string {
  return canonicalize({
    kind: 'auditeur.erasure',
    v: 1,
    tenantId: receipt.tenantId,
    subjectId: receipt.subjectId,
    requestRef: receipt.requestRef,
    eventId: receipt.eventId,
    sequence: signed.sequence,
    kidsDestroyed: receipt.kidsDestroyed,
    entriesAffected: receipt.entriesAffected,
    erasedAt: receipt.erasedAt,
    keyId: signed.keyId,
  });
}

export function certificateSignatureValid(
  key: VerifyingKey,
  certificate: ErasureCertificate,
): Promise<boolean> {
  return verifyBytes(key, certificate.signature, utf8(certificate.payload));
}

/** Signs a certificate for each erasure whose entry is sealed. Returns how many. */
export async function certifyErasures(
  db: DatabaseAdapter<unknown>,
  key: SigningKey,
  limit: number,
): Promise<number> {
  const waiting = await db.uncertifiedErasures({ limit });

  for (const { receipt, sequence } of waiting) {
    const payload = erasurePayload(receipt, { sequence, keyId: key.keyId });

    await db.insertCertificate({
      tenantId: receipt.tenantId,
      eventId: receipt.eventId,
      payload,
      keyId: key.keyId,
      signature: await signBytes(key, utf8(payload)),
    });
  }

  return waiting.length;
}
