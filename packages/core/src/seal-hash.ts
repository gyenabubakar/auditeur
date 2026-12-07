import { canonicalize } from './canonicalize.ts';

export const FORMAT_VERSION = 1;

/** What a seal hash covers. Hashes are lowercase hex; see spec/entry-v1.md, section 2.3. */
export interface SealInput {
  tenantId: string;
  sequence: number;
  eventId: string;
  /** RFC 3339 UTC with millisecond precision, such as `2026-01-31T09:15:00.000Z`. */
  recordedAt: string;
  bodyHash: string;
  /** The seal hash of `sequence - 1` in the same tenant, or `null` for sequence 1. */
  prevHash: string | null;
}

const HEX_SHA256 = /^[0-9a-f]{64}$/;
const RECORDED_AT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

/** SHA-256 as lowercase hex. A string is hashed as its UTF-8 bytes. */
export async function sha256Hex(data: string | Uint8Array<ArrayBuffer>): Promise<string> {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
  const digest = await crypto.subtle.digest('SHA-256', bytes);

  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * The hash that links an entry into its tenant's chain:
 * `SHA-256(JCS({ format, tenantId, sequence, eventId, recordedAt, bodyHash, prevHash }))`.
 *
 * Throws when the input could be written more than one way (uppercase hex, another time
 * format), because two writers would then compute different hashes for the same entry.
 */
export function sealHash(input: SealInput): Promise<string> {
  assertSealInput(input);

  return sha256Hex(
    canonicalize({
      format: FORMAT_VERSION,
      tenantId: input.tenantId,
      sequence: input.sequence,
      eventId: input.eventId,
      recordedAt: input.recordedAt,
      bodyHash: input.bodyHash,
      prevHash: input.prevHash,
    }),
  );
}

function assertSealInput(input: SealInput): void {
  assertNonEmpty(input.tenantId, 'tenantId');
  assertNonEmpty(input.eventId, 'eventId');

  assertSequence(input);
  assertHash(input.bodyHash, 'bodyHash');
  if (input.prevHash !== null) assertHash(input.prevHash, 'prevHash');
  assertRecordedAt(input.recordedAt);
}

function assertNonEmpty(value: string, name: string): void {
  if (typeof value !== 'string' || value === '') {
    throw new TypeError(`sealHash: ${name} must be a non-empty string`);
  }
}

function assertSequence(input: SealInput): void {
  if (!Number.isSafeInteger(input.sequence) || input.sequence < 1) {
    throw new RangeError('sealHash: sequence must be a safe integer of 1 or more');
  }

  if ((input.sequence === 1) !== (input.prevHash === null)) {
    throw new TypeError('sealHash: prevHash must be null for sequence 1, and only for sequence 1');
  }
}

function assertHash(value: string, name: string): void {
  if (typeof value !== 'string' || !HEX_SHA256.test(value)) {
    throw new TypeError(`sealHash: ${name} must be a SHA-256 hash as 64 lowercase hex characters`);
  }
}

function assertRecordedAt(value: string): void {
  // The round trip rejects dates that match the pattern but do not exist, like 2026-02-30.
  const time = typeof value === 'string' && RECORDED_AT.test(value) ? Date.parse(value) : NaN;

  if (Number.isNaN(time) || new Date(time).toISOString() !== value) {
    throw new TypeError(
      'sealHash: recordedAt must be RFC 3339 UTC with milliseconds, like 2026-01-31T09:15:00.000Z',
    );
  }
}
