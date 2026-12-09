import type { StandardJSONSchemaV1, StandardSchemaV1 } from '@standard-schema/spec';

export type AnySchema = StandardSchemaV1<unknown, unknown>;

export type SchemaOutput<S> = S extends StandardSchemaV1 ? StandardSchemaV1.InferOutput<S> : never;

export type SchemaInput<S> = S extends StandardSchemaV1 ? StandardSchemaV1.InferInput<S> : never;

/** Runs a Standard Schema check, sync or async. */
export async function validate(
  schema: AnySchema,
  value: unknown,
): Promise<StandardSchemaV1.Result<unknown>> {
  return schema['~standard'].validate(value);
}

/** An issue's path as plain keys. */
export function issueKeys(issue: StandardSchemaV1.Issue): PropertyKey[] {
  return (issue.path ?? []).map((segment) => (typeof segment === 'object' ? segment.key : segment));
}

/**
 * The top-level fields an object schema declares, from its Standard JSON Schema when the
 * library provides one (zod and arktype do), or `null` when it cannot say.
 */
export function declaredKeys(schema: AnySchema): Set<string> | null {
  const converter = (schema['~standard'] as Partial<StandardJSONSchemaV1.Props>).jsonSchema;

  try {
    const json = converter?.input({ target: 'draft-2020-12' });
    const properties = json?.properties;

    if (typeof properties !== 'object' || properties === null) return null;

    return new Set(Object.keys(properties));
  } catch {
    return null;
  }
}

/**
 * Makes schema issues safe to throw, since error messages end up in logs:
 * - paths become plain keys (some libraries put the checked object, values and all, in each
 *   path segment);
 * - the message of an issue on a value under a privacy marker, or on an object that contains
 *   one, is replaced (some libraries put the rejected value in the message).
 */
export function hidePrivateIssues(
  issues: readonly StandardSchemaV1.Issue[],
  marked: readonly string[][],
): StandardSchemaV1.Issue[] {
  return issues.map((issue) => {
    const path = issueKeys(issue);
    const keys = path.map(String);
    const covered = marked.some((prefix) => startsWith(keys, prefix) || startsWith(prefix, keys));

    if (covered) {
      return { message: 'is not valid (the value is private, so it is not shown)', path };
    }

    return { message: issue.message, path };
  });
}

function startsWith(list: readonly string[], prefix: readonly string[]): boolean {
  return prefix.every((key, index) => list[index] === key);
}
