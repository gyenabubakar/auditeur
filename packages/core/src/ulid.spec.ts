import { describe, expect, it } from 'vitest';
import { isUlid, ulid } from './ulid.ts';

describe('ulid', () => {
  it('makes canonical ULIDs that start with the time', () => {
    const id = ulid(Date.UTC(2026, 0, 31));

    expect(isUlid(id)).toBe(true);
    // Date.UTC(2026, 0, 31).toString(32) is '1jg8lis00'; in Crockford's alphabet, padded to 10.
    expect(id.slice(0, 10)).toBe('01KG8NJW00');
  });

  it('sorts ids made in the same millisecond in the order they were made', () => {
    const now = Date.UTC(2026, 0, 31, 9);
    const ids = Array.from({ length: 1000 }, () => ulid(now));

    expect([...ids].sort()).toEqual(ids);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('rejects times out of range', () => {
    expect(() => ulid(-1)).toThrow(RangeError);
    expect(() => ulid(2 ** 48)).toThrow(RangeError);
  });
});
