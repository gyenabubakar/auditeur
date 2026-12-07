import { setOwn } from './data.ts';

/** `T` as it looks once stored: dates become ISO strings. */
export type Jsonify<T> = T extends Date
  ? string
  : T extends readonly (infer I)[]
    ? Jsonify<I>[]
    : T extends object
      ? { [K in keyof T]: Jsonify<T[K]> }
      : T;

export interface DiffResult<T> {
  fields: string[];
  before: Partial<Jsonify<T>> | null;
  after: Partial<Jsonify<T>> | null;
}

export interface DiffOptions<T> {
  /** Compare only these fields. */
  only?: readonly (keyof T & string)[];
  /** Leave these fields out. */
  ignore?: readonly (keyof T & string)[];
}

type Side = Record<string, unknown> | null | undefined;

/**
 * The fields that changed between two versions of a record, and their values on each side.
 * `null` or `undefined` for a side means the record did not exist then. A field set to the
 * value it already had is not a change, and `undefined` counts as missing.
 */
export function diff<T extends object>(
  before: T,
  after: T | null | undefined,
  options?: DiffOptions<T>,
): DiffResult<T>;
export function diff<T extends object>(
  before: T | null | undefined,
  after: T,
  options?: DiffOptions<T>,
): DiffResult<T>;
export function diff<T extends object>(
  before: T | null | undefined,
  after: T | null | undefined,
  options?: DiffOptions<T>,
): DiffResult<T> | null;
export function diff<T extends object>(
  before: T | null | undefined,
  after: T | null | undefined,
  options: DiffOptions<T> = {},
): DiffResult<T> | null {
  const left = pick(before as Side, options);
  const right = pick(after as Side, options);

  if (left === null && right === null) return null;

  const keys = new Set([...Object.keys(left ?? {}), ...Object.keys(right ?? {})]);
  const fields = [...keys]
    .filter((key) => !isEqual(toJson(own(left, key)), toJson(own(right, key))))
    .sort();

  return {
    fields,
    before: left === null ? null : (narrow(left, fields) as Partial<Jsonify<T>>),
    after: right === null ? null : (narrow(right, fields) as Partial<Jsonify<T>>),
  };
}

function pick<T>(side: Side, options: DiffOptions<T>): Record<string, unknown> | null {
  if (side === null || side === undefined) return null;

  const only = options.only === undefined ? null : new Set<string>(options.only);
  const ignore = new Set<string>(options.ignore ?? []);
  const picked: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(side)) {
    if (value === undefined || ignore.has(key) || (only !== null && !only.has(key))) continue;

    setOwn(picked, key, value);
  }

  return picked;
}

function narrow(side: Record<string, unknown>, fields: readonly string[]): Record<string, unknown> {
  const narrowed: Record<string, unknown> = {};

  for (const key of fields) {
    if (Object.hasOwn(side, key)) setOwn(narrowed, key, toJson(side[key]));
  }

  return narrowed;
}

function toJson(value: unknown): unknown {
  if (value instanceof Date) return value.toISOString();

  if (Array.isArray(value)) return value.map(toJson);

  if (isRecord(value)) {
    const out: Record<string, unknown> = {};

    for (const [key, item] of Object.entries(value)) {
      if (item !== undefined) setOwn(out, key, toJson(item));
    }

    return out;
  }

  return value;
}

/** Compares values in their stored (JSON) form. */
function isEqual(a: unknown, b: unknown): boolean {
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, index) => isEqual(item, b[index]));
  }

  if (isRecord(a) && isRecord(b)) {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);

    return [...keys].every((key) => isEqual(own(a, key), own(b, key)));
  }

  return Object.is(a, b) || (a === 0 && b === 0);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;

  const proto = Object.getPrototypeOf(value);

  return proto === Object.prototype || proto === null;
}

/** An own property only: `record.__proto__` would read the prototype instead. */
function own(record: Record<string, unknown> | null, key: string): unknown {
  return record !== null && Object.hasOwn(record, key) ? record[key] : undefined;
}
