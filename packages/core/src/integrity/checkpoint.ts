import { canonicalize } from '~/canonicalize.ts';
import { utf8 } from '~/encoding.ts';
import type { Checkpoint } from '~/adapter.ts';
import { signBytes, verifyBytes } from './signing.ts';
import type { SigningKey, VerifyingKey } from './signing.ts';

/** What a checkpoint signature covers (spec section 9). `kind` keeps it from being reused. */
export function checkpointPayload(
  checkpoint: Omit<Checkpoint, 'signature'>,
): Uint8Array<ArrayBuffer> {
  return utf8(
    canonicalize({
      kind: 'auditeur.checkpoint',
      v: 1,
      tenantId: checkpoint.tenantId,
      sequence: checkpoint.sequence,
      headHash: checkpoint.headHash,
      createdAt: checkpoint.createdAt,
      keyId: checkpoint.keyId,
    }),
  );
}

export async function signCheckpoint(
  key: SigningKey,
  unsigned: Omit<Checkpoint, 'signature' | 'keyId'>,
): Promise<Checkpoint> {
  const body = { ...unsigned, keyId: key.keyId };

  return { ...body, signature: await signBytes(key, checkpointPayload(body)) };
}

export function checkpointSignatureValid(
  key: VerifyingKey,
  checkpoint: Checkpoint,
): Promise<boolean> {
  return verifyBytes(key, checkpoint.signature, checkpointPayload(checkpoint));
}

/** The same checkpoint, field for field: how a copy from an anchor is compared. */
export function sameCheckpoint(a: Checkpoint, b: Checkpoint): boolean {
  return (
    a.tenantId === b.tenantId &&
    a.sequence === b.sequence &&
    a.headHash === b.headHash &&
    a.createdAt === b.createdAt &&
    a.keyId === b.keyId &&
    a.signature === b.signature
  );
}

/** Reads a checkpoint from untrusted JSON, such as an anchor's copy. `null` if malformed. */
export function parseCheckpoint(value: unknown): Checkpoint | null {
  if (typeof value !== 'object' || value === null) return null;

  const c = value as Record<string, unknown>;

  if (
    typeof c.tenantId !== 'string' ||
    typeof c.sequence !== 'number' ||
    !Number.isSafeInteger(c.sequence) ||
    typeof c.headHash !== 'string' ||
    typeof c.createdAt !== 'string' ||
    typeof c.keyId !== 'string' ||
    typeof c.signature !== 'string'
  ) {
    return null;
  }

  return {
    tenantId: c.tenantId,
    sequence: c.sequence,
    headHash: c.headHash,
    createdAt: c.createdAt,
    keyId: c.keyId,
    signature: c.signature,
  };
}
