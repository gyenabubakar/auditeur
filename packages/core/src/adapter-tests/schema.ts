import type { StandardSchemaV1 } from '@standard-schema/spec';

/**
 * Just enough of a schema library for the fixture's events: the conformance suite ships with
 * auditeur, so it cannot use zod or valibot.
 */
function schema<T>(test: (value: unknown) => value is T, expected: string): StandardSchemaV1<T> {
  return {
    '~standard': {
      version: 1,
      vendor: 'auditeur-conformance',
      validate: (value) =>
        test(value) ? { value } : { issues: [{ message: `Expected ${expected}` }] },
    },
  };
}

export function string(): StandardSchemaV1<string> {
  return schema((value): value is string => typeof value === 'string', 'a string');
}

export function number(): StandardSchemaV1<number> {
  return schema((value): value is number => typeof value === 'number', 'a number');
}

type Shape = Record<string, StandardSchemaV1>;

type OutputOf<S extends Shape> = { [K in keyof S]: StandardSchemaV1.InferOutput<S[K]> };

export function object<S extends Shape>(shape: S): StandardSchemaV1<OutputOf<S>> {
  return schema(
    (value): value is OutputOf<S> =>
      typeof value === 'object' &&
      value !== null &&
      Object.entries(shape).every((entry) => {
        const field = (value as Record<string, unknown>)[entry[0]];

        // A side of `changes` holds only the fields that changed.
        if (field === undefined) return true;

        const result = entry[1]['~standard'].validate(field);

        return !(result instanceof Promise) && result.issues === undefined;
      }),
    'an object',
  );
}
