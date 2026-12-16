export type Json = null | boolean | number | string | readonly Json[] | JsonObject;

export interface JsonObject {
  readonly [key: string]: Json;
}

const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

/** Whether a string is valid Unicode, as RFC 8785 requires: no lone surrogates. */
export function isWellFormed(value: string): boolean {
  return !LONE_SURROGATE.test(value);
}

/**
 * Serialize a JSON value with the JSON Canonicalization Scheme (RFC 8785): object keys sorted
 * by UTF-16 code units, no whitespace, ECMAScript number and string formatting.
 *
 * Throws on anything that is not plain JSON, instead of dropping it the way `JSON.stringify`
 * does: `undefined`, functions, symbols, bigints, non-finite numbers, sparse arrays, class
 * instances such as `Date`, and strings with lone surrogates (RFC 8785 requires I-JSON).
 */
export function canonicalize(value: Json): string {
  return serialize(value, '$');
}

function serialize(value: unknown, path: string): string {
  if (value === null || typeof value === 'boolean') return JSON.stringify(value);

  if (typeof value === 'number') return serializeNumber(value, path);

  if (typeof value === 'string') return serializeString(value, path);

  if (Array.isArray(value)) return serializeArray(value, path);

  if (isPlainObject(value)) return serializeObject(value, path);

  throw new TypeError(`canonicalize: ${describe(value)} at ${path} is not JSON`);
}

function serializeNumber(value: number, path: string): string {
  if (!Number.isFinite(value)) {
    throw new RangeError(`canonicalize: ${value} at ${path} is not a finite number`);
  }

  return JSON.stringify(value);
}

function serializeString(value: string, path: string): string {
  if (LONE_SURROGATE.test(value)) {
    throw new TypeError(`canonicalize: string at ${path} has a lone surrogate`);
  }

  return JSON.stringify(value);
}

function serializeArray(value: readonly unknown[], path: string): string {
  // Array.from visits holes as undefined, so a sparse array throws instead of shrinking.
  const items = Array.from(value, (item, index) => serialize(item, `${path}[${index}]`));

  return `[${items.join(',')}]`;
}

function serializeObject(value: Record<string, unknown>, path: string): string {
  const members = Object.keys(value)
    .sort()
    .map((key) => {
      const memberPath = `${path}[${JSON.stringify(key)}]`;

      return `${serializeString(key, memberPath)}:${serialize(value[key], memberPath)}`;
    });

  return `{${members.join(',')}}`;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) return false;

  const proto = Object.getPrototypeOf(value);

  return proto === Object.prototype || proto === null;
}

function describe(value: unknown): string {
  if (typeof value === 'object' && value !== null) return value.constructor?.name ?? 'object';

  return typeof value;
}
