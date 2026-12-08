import { describe, expect, it } from 'vitest';
import type { StandardSchemaV1 } from '@standard-schema/spec';
import { declaredKeys } from '~/schema.ts';
import {
  array,
  boolean,
  nullable,
  number,
  object,
  oneOf,
  optional,
  record,
  string,
} from './schema.ts';

const Key = object({
  name: string(),
  scopes: array(string()),
  expiresAt: nullable(string()),
  kind: optional(oneOf(['live', 'test'])),
  limits: optional(object({ perMinute: number(), burst: boolean() })),
});

function check(value: unknown): StandardSchemaV1.Result<unknown> {
  return Key['~standard'].validate(value) as StandardSchemaV1.Result<unknown>;
}

describe('the catalog schema helper', () => {
  it('keeps declared fields only, at every level', () => {
    expect(
      check({
        name: 'CI',
        scopes: ['read'],
        expiresAt: null,
        extra: 'x',
        limits: { perMinute: 60, burst: false, extra: 1 },
      }),
    ).toEqual({
      value: {
        name: 'CI',
        scopes: ['read'],
        expiresAt: null,
        limits: { perMinute: 60, burst: false },
      },
    });
  });

  it('reports each bad field by its path', () => {
    expect(check({ scopes: ['read', 2], expiresAt: 1, kind: 'other' }).issues).toEqual([
      { message: 'Required', path: ['name'] },
      { message: 'Expected a string', path: ['scopes', 1] },
      { message: 'Expected a string', path: ['expiresAt'] },
      { message: 'Expected one of: live, test', path: ['kind'] },
    ]);
    expect(check([]).issues).toEqual([{ message: 'Expected an object' }]);
    expect(number()['~standard'].validate(Number.NaN)).toHaveProperty('issues');
  });

  it('lists its fields, so a side of changes may hold only the ones that changed', () => {
    expect(declaredKeys(Key)).toEqual(new Set(['name', 'scopes', 'expiresAt', 'kind', 'limits']));
    expect(declaredKeys(record())).toBeNull();
  });
});
