import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { canonicalize } from './canonicalize.ts';
import { diff } from './diff.ts';
import type { Json } from './canonicalize.ts';

const record = fc.dictionary(
  fc.constantFrom('a', 'b', 'c', 'd', 'role', 'email'),
  fc.oneof(fc.jsonValue(), fc.constant(undefined)),
  { maxKeys: 6 },
) as fc.Arbitrary<Record<string, unknown>>;

function stored(value: unknown): string {
  return value === undefined ? 'missing' : canonicalize(value as Json);
}

describe('diff', () => {
  it('finds no change between a record and itself', () => {
    fc.assert(
      fc.property(record, (value) => {
        expect(diff(value, structuredClone(value))!.fields).toEqual([]);
      }),
    );
  });

  it('lists exactly the fields whose stored values differ, sorted', () => {
    fc.assert(
      fc.property(record, record, (before, after) => {
        const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
        const expected = [...keys].filter((key) => stored(before[key]) !== stored(after[key]));

        expect(diff(before, after)!.fields).toEqual(expected.sort());
      }),
    );
  });

  it('keeps only the changed fields on each side', () => {
    fc.assert(
      fc.property(record, record, (before, after) => {
        const result = diff(before, after)!;

        for (const side of [result.before, result.after]) {
          for (const key of Object.keys(side!)) expect(result.fields).toContain(key);
        }
      }),
    );
  });

  it('rebuilds the new record from the old one and the diff', () => {
    fc.assert(
      fc.property(record, record, (before, after) => {
        const result = diff(before, after)!;
        const rebuilt: Record<string, unknown> = { ...before };

        for (const key of result.fields) {
          rebuilt[key] = (result.after as Record<string, unknown>)[key];
        }

        for (const key of new Set([...Object.keys(rebuilt), ...Object.keys(after)])) {
          expect(stored(rebuilt[key])).toBe(stored(after[key]));
        }
      }),
    );
  });

  it('does not count setting a field to its current value', () => {
    expect(diff({ role: 'admin', name: 'Zoë' }, { role: 'admin', name: 'Zoe' })).toEqual({
      fields: ['name'],
      before: { name: 'Zoë' },
      after: { name: 'Zoe' },
    });
  });

  it('keeps a key named __proto__ as data', () => {
    const after = JSON.parse('{"__proto__":{"x":1}}') as Record<string, unknown>;
    const result = diff({}, after)!;

    expect(result.fields).toEqual(['__proto__']);
    expect(Object.hasOwn(result.after!, '__proto__')).toBe(true);
    expect(JSON.stringify(result.after)).toBe('{"__proto__":{"x":1}}');
    expect(diff({}, {})!.fields).toEqual([]);
  });

  it('treats undefined as missing', () => {
    expect(diff({ a: 1, b: undefined }, { a: 1 })!.fields).toEqual([]);
    expect(diff({ a: 1 }, { a: 1, b: 2 })).toEqual({ fields: ['b'], before: {}, after: { b: 2 } });
  });

  it('compares dates by time and stores them as ISO strings', () => {
    const at = '2026-01-31T09:15:00.000Z';

    expect(diff({ at: new Date(at) }, { at: new Date(at) })!.fields).toEqual([]);
    expect(diff({ at: new Date(at) }, { at })!.fields).toEqual([]);
    expect(diff({ at: null }, { at: new Date(at) })!.after).toEqual({ at });
  });

  it('compares nested objects and arrays deeply', () => {
    expect(diff({ a: { b: [1, { c: 2 }] } }, { a: { b: [1, { c: 2 }] } })!.fields).toEqual([]);
    expect(diff({ a: { b: [1, { c: 2 }] } }, { a: { b: [1, { c: 3 }] } })!.fields).toEqual(['a']);
  });

  it('lists every field of a record that was created or removed', () => {
    expect(diff(null, { b: 1, a: undefined, c: 2 })).toEqual({
      fields: ['b', 'c'],
      before: null,
      after: { b: 1, c: 2 },
    });
    expect(diff({ a: 1 }, undefined)).toEqual({ fields: ['a'], before: { a: 1 }, after: null });
    expect(diff(null, null)).toBeNull();
  });

  it('applies only and ignore', () => {
    const before = { role: 'viewer', name: 'A', email: 'a@x.dev' };
    const after = { role: 'admin', name: 'B', email: 'b@x.dev' };

    expect(diff(before, after, { only: ['role'] })!.fields).toEqual(['role']);
    expect(diff(before, after, { ignore: ['email'] })!.fields).toEqual(['name', 'role']);
  });
});
