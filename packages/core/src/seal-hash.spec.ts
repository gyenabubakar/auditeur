import { describe, expect, it } from 'vitest';
// oxlint-disable-next-line no-restricted-imports -- the shared vectors live in the repo's spec/
import vectors from '../../../spec/vectors/seal-v1.json' with { type: 'json' };
import { canonicalize } from './canonicalize.ts';
import { sealHash, sha256Hex } from './seal-hash.ts';
import type { Json } from './canonicalize.ts';
import type { SealInput } from './seal-hash.ts';

const FIRST = vectors.vectors[0]!.seal as SealInput;
const SECOND = vectors.vectors[1]!.seal as SealInput;

describe('seal hash vectors (spec/vectors/seal-v1.json)', () => {
  it.each(vectors.vectors)('$name', async (vector) => {
    expect(canonicalize(JSON.parse(vector.body) as Json)).toBe(vector.body);
    expect(await sha256Hex(vector.body)).toBe(vector.bodyHash);
    expect(await sealHash(vector.seal as SealInput)).toBe(vector.sealHash);
  });

  it('links each entry to the one before it in the same tenant', () => {
    const [first, second, third] = vectors.vectors;

    expect(second!.seal.prevHash).toBe(first!.sealHash);
    expect(third!.seal.prevHash).toBe(second!.sealHash);
  });
});

describe('sha256Hex', () => {
  it('hashes a string as UTF-8, the same as its bytes', async () => {
    const text = 'Zoë 😂';

    expect(await sha256Hex(text)).toBe(await sha256Hex(new TextEncoder().encode(text)));
  });

  it('matches the known hash of the empty string', async () => {
    expect(await sha256Hex('')).toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    );
  });
});

describe('sealHash input checks', () => {
  it.each<[string, Partial<SealInput>]>([
    ['an empty tenant id', { tenantId: '' }],
    ['an empty event id', { eventId: '' }],
    ['sequence 0', { sequence: 0 }],
    ['a fractional sequence', { sequence: 1.5 }],
    ['an unsafe sequence', { sequence: 2 ** 53 }],
    ['a prevHash on sequence 1', { prevHash: SECOND.bodyHash }],
    ['uppercase hex', { bodyHash: FIRST.bodyHash.toUpperCase() }],
    ['a short hash', { bodyHash: FIRST.bodyHash.slice(2) }],
    ['seconds without milliseconds', { recordedAt: '2026-01-31T09:15:00Z' }],
    ['a time zone offset', { recordedAt: '2026-01-31T10:15:00.000+01:00' }],
    ['a date that does not exist', { recordedAt: '2026-02-30T09:15:00.000Z' }],
  ])('rejects %s', (_name, change) => {
    expect(() => sealHash({ ...FIRST, ...change })).toThrow(/sealHash/);
  });

  it('rejects a missing prevHash after sequence 1', () => {
    expect(() => sealHash({ ...SECOND, prevHash: null })).toThrow(/prevHash/);
  });
});
