import type { StandardJSONSchemaV1, StandardSchemaV1 } from '@standard-schema/spec';

/**
 * Just enough of a schema library for the catalog's events: core has no schema library
 * dependency. A copied event can swap these for zod, valibot or arktype.
 */
export interface Schema<T> extends StandardSchemaV1<T> {
  readonly '~standard': StandardSchemaV1.Props<T> & StandardJSONSchemaV1.Props<T>;
  /** An object field may be left out. */
  readonly optional: boolean;
}

type Check = (value: unknown) => readonly StandardSchemaV1.Issue[];

interface SchemaParts {
  check: Check;
  json: Record<string, unknown>;
  optional?: boolean;
  /** What a valid value becomes. Defaults to the value itself. */
  output?: (value: unknown) => unknown;
}

function schema<T>(parts: SchemaParts): Schema<T> {
  function json(): Record<string, unknown> {
    return parts.json;
  }

  return {
    optional: parts.optional ?? false,
    '~standard': {
      version: 1,
      vendor: 'auditeur',
      validate(value) {
        const issues = parts.check(value);

        if (issues.length > 0) return { issues };

        return { value: (parts.output ? parts.output(value) : value) as T };
      },
      jsonSchema: { input: json, output: json },
    },
  };
}

function expect(test: (value: unknown) => boolean, message: string): Check {
  return (value) => (test(value) ? [] : [{ message }]);
}

function issuesOf(item: Schema<unknown>, value: unknown): readonly StandardSchemaV1.Issue[] {
  const result = item['~standard'].validate(value) as StandardSchemaV1.Result<unknown>;

  return result.issues ?? [];
}

function jsonOf(item: Schema<unknown>): Record<string, unknown> {
  return item['~standard'].jsonSchema.input({ target: 'draft-2020-12' });
}

function valueOf(item: Schema<unknown>, value: unknown): unknown {
  return (item['~standard'].validate(value) as StandardSchemaV1.SuccessResult<unknown>).value;
}

function prefixed(
  key: PropertyKey,
  issues: readonly StandardSchemaV1.Issue[],
): StandardSchemaV1.Issue[] {
  return issues.map((issue) => ({ message: issue.message, path: [key, ...(issue.path ?? [])] }));
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function string(): Schema<string> {
  return schema({
    check: expect((value) => typeof value === 'string', 'Expected a string'),
    json: { type: 'string' },
  });
}

/** One of a fixed list of strings. */
export function oneOf<const V extends readonly string[]>(values: V): Schema<V[number]> {
  return schema({
    check: expect(
      (value) => typeof value === 'string' && values.includes(value),
      `Expected one of: ${values.join(', ')}`,
    ),
    json: { type: 'string', enum: values },
  });
}

/** A finite number. */
export function number(): Schema<number> {
  return schema({
    check: expect(
      (value) => typeof value === 'number' && Number.isFinite(value),
      'Expected a number',
    ),
    json: { type: 'number' },
  });
}

export function boolean(): Schema<boolean> {
  return schema({
    check: expect((value) => typeof value === 'boolean', 'Expected true or false'),
    json: { type: 'boolean' },
  });
}

export function array<T>(item: Schema<T>): Schema<T[]> {
  return schema({
    check: (value) =>
      Array.isArray(value)
        ? value.flatMap((element, index) => prefixed(index, issuesOf(item, element)))
        : [{ message: 'Expected a list' }],
    output: (value) => (value as unknown[]).map((element) => valueOf(item, element)),
    json: { type: 'array', items: jsonOf(item) },
  });
}

export function nullable<T>(item: Schema<T>): Schema<T | null> {
  return schema({
    check: (value) => (value === null ? [] : issuesOf(item, value)),
    output: (value) => (value === null ? null : valueOf(item, value)),
    json: { anyOf: [jsonOf(item), { type: 'null' }] },
  });
}

/** A field of an `object()` that may be left out. */
export function optional<T>(item: Schema<T>): Schema<T | undefined> {
  return schema({
    check: (value) => (value === undefined ? [] : issuesOf(item, value)),
    output: (value) => (value === undefined ? undefined : valueOf(item, value)),
    json: jsonOf(item),
    optional: true,
  });
}

type Shape = Record<string, Schema<unknown>>;

type OptionalKeys<S extends Shape> = {
  [K in keyof S]: undefined extends StandardSchemaV1.InferOutput<S[K]> ? K : never;
}[keyof S];

type ObjectOf<S extends Shape> = {
  [K in Exclude<keyof S, OptionalKeys<S>>]: StandardSchemaV1.InferOutput<S[K]>;
} & {
  [K in OptionalKeys<S>]?: Exclude<StandardSchemaV1.InferOutput<S[K]>, undefined>;
};

type Flat<T> = { [K in keyof T]: T[K] };

/**
 * An object with these fields. Fields it does not declare are left out of the output, so a
 * column passed by mistake is never stored.
 */
export function object<S extends Shape>(shape: S): Schema<Flat<ObjectOf<S>>> {
  const keys = Object.keys(shape);
  const properties: Record<string, unknown> = {};

  for (const key of keys) properties[key] = jsonOf(shape[key]!);

  return schema({
    check(value) {
      if (!isPlainObject(value)) return [{ message: 'Expected an object' }];

      const issues: StandardSchemaV1.Issue[] = [];

      for (const key of keys) {
        const item = shape[key]!;
        const field = Object.hasOwn(value, key) ? value[key] : undefined;

        if (field === undefined && !item.optional) {
          issues.push({ message: 'Required', path: [key] });
        } else {
          issues.push(...prefixed(key, issuesOf(item, field)));
        }
      }

      return issues;
    },
    output(value) {
      const source = value as Record<string, unknown>;
      const kept: Record<string, unknown> = {};

      for (const key of keys) {
        if (source[key] !== undefined) kept[key] = valueOf(shape[key]!, source[key]);
      }

      return kept;
    },
    json: {
      type: 'object',
      properties,
      required: keys.filter((key) => !shape[key]!.optional),
    },
  });
}

/** Any JSON object, kept as it is. For data whose fields each app chooses, such as settings. */
export function record(): Schema<Record<string, unknown>> {
  return schema({
    check: expect(isPlainObject, 'Expected an object'),
    json: { type: 'object' },
  });
}
