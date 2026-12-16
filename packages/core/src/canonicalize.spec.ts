import { describe, expect, it } from 'vitest';
import { JCS_CASES, NUMBER_SAMPLES } from './_test/rfc8785.ts';
import { canonicalize } from './canonicalize.ts';
import type { Json } from './canonicalize.ts';

function fromIeee754(hex: string): number {
  const view = new DataView(new ArrayBuffer(8));

  view.setBigUint64(0, BigInt(`0x${hex}`));

  return view.getFloat64(0);
}

describe('canonicalize', () => {
  it.each(JCS_CASES)('matches the JCS reference output: $name', (testCase) => {
    expect(canonicalize(JSON.parse(testCase.input))).toBe(testCase.expected);
  });

  it.each(NUMBER_SAMPLES)('serializes the RFC 8785 number sample %s', (hex, json) => {
    const value = fromIeee754(hex);

    if (json === null) {
      expect(() => canonicalize(value)).toThrow(RangeError);
    } else {
      expect(canonicalize(value)).toBe(json);
    }
  });

  it('ignores the order keys were added in', () => {
    expect(canonicalize({ b: 1, a: { d: 2, c: 3 } })).toBe(
      canonicalize({ a: { c: 3, d: 2 }, b: 1 }),
    );
  });

  it('accepts objects with no prototype', () => {
    const value = Object.assign(Object.create(null), { b: 2, a: 1 });

    expect(canonicalize(value)).toBe('{"a":1,"b":2}');
  });

  it.each([
    ['undefined', { a: undefined }],
    ['a function', { a: () => 1 }],
    ['a symbol', [Symbol('x')]],
    ['a bigint', { a: 1n }],
    ['a Date', { a: new Date(0) }],
    ['a Map', { a: new Map() }],
    ['a sparse array', new Array(2)],
    ['a lone high surrogate', '\ud83d'],
    ['a lone low surrogate', 'a\ude02b'],
    ['a lone surrogate in a key', { '\ud83d': 1 }],
  ])('throws on %s instead of dropping it', (_name, value) => {
    expect(() => canonicalize(value as unknown as Json)).toThrow(/canonicalize/);
  });

  it('says where the bad value is', () => {
    expect(() => canonicalize({ a: [{ b: NaN }] })).toThrow('$["a"][0]["b"]');
  });
});
