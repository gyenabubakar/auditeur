import { isWellFormed } from './canonicalize.ts';
import { AuditValidationError } from './errors.ts';
import type { Json, JsonObject } from './canonicalize.ts';

/** Rejects text that is not valid Unicode (a lone surrogate), which cannot be stored. */
export function wellFormed(value: string, where: string): string {
  if (!isWellFormed(value)) {
    throw new AuditValidationError(`${where} is not valid Unicode (it has a lone surrogate)`);
  }

  return value;
}

/** The longest id kept in a search column, such as a tenant, user or request ID. */
const MAX_IDENTIFIER = 512;

/**
 * An id kept in a search column, such as a tenant or user id. Databases cannot store the NUL
 * character in text (Postgres refuses it), and an index row has a size limit, so a NUL or a
 * value over `MAX_IDENTIFIER` characters is rejected here, before anything is written.
 */
export function identifier(value: string, where: string): string {
  if (value.includes('\u0000')) {
    throw new AuditValidationError(`${where} must not contain the NUL character (\\u0000)`);
  }

  if (value.length > MAX_IDENTIFIER) {
    throw new AuditValidationError(`${where} must be at most ${MAX_IDENTIFIER} characters`);
  }

  return wellFormed(value, where);
}

/** The longest name, id or label a client may give: an agent's name, a tool's name. */
export const MAX_LABEL = 200;

/**
 * Like `identifier()`, for a name or id a client can choose, such as an agent's: it also has a
 * length limit, because search columns are indexed and an index row has a size limit.
 */
export function label(value: string, where: string): string {
  identifier(value, where);

  if (value.length > MAX_LABEL) {
    throw new AuditValidationError(`${where} must be at most ${MAX_LABEL} characters`);
  }

  return value;
}

const LONE_SURROGATES = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

/**
 * Makes text a client chose safe to store, instead of failing the write: a lone surrogate
 * becomes U+FFFD, and the text is cut to `max` characters.
 */
export function clamp(value: string, max: number): string {
  const text = value.replace(LONE_SURROGATES, '�');

  if (text.length <= max) return text;

  const cut = text.slice(0, max);

  return /[\uD800-\uDBFF]$/.test(cut) ? cut.slice(0, -1) : cut;
}

/**
 * Checks caller data against spec section 3.3 and returns it as plain JSON: object members
 * set to `undefined` are removed, and anything else that is not JSON is rejected, never
 * converted. Object keys may not start with `$`, which is reserved for envelopes.
 */
function callerJson(value: unknown, where: string): Json {
  if (value === null || typeof value === 'boolean') return value;

  if (typeof value === 'string') return wellFormed(value, where);

  if (typeof value === 'number') {
    if (Number.isFinite(value) && (!Number.isInteger(value) || Number.isSafeInteger(value))) {
      return value;
    }

    throw new AuditValidationError(
      `${where} is ${value}; write large or non-finite numbers as strings`,
    );
  }

  if (Array.isArray(value)) {
    return Array.from(value, (item, index) => {
      if (item === undefined) throw new AuditValidationError(`${where}[${index}] is undefined`);

      return callerJson(item, `${where}[${index}]`);
    });
  }

  if (isPlainObject(value)) return callerObject(value, where);

  throw new AuditValidationError(`${where} is not JSON (${describe(value)}); convert it first`);
}

export function callerObject(value: unknown, where: string): JsonObject {
  if (!isPlainObject(value)) throw new AuditValidationError(`${where} must be a plain object`);

  const out: Record<string, Json> = {};

  for (const [key, item] of Object.entries(value)) {
    wellFormed(key, `a key in ${where}`);

    if (key.startsWith('$')) {
      throw new AuditValidationError(`${where}.${key}: keys starting with $ are reserved`);
    }

    if (item !== undefined) setOwn(out, key, callerJson(item, `${where}.${key}`));
  }

  return out;
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;

  const proto = Object.getPrototypeOf(value);

  return proto === Object.prototype || proto === null;
}

/** The value at a list of object keys, or `undefined` when a step is missing. */
export function getAt(root: unknown, keys: readonly string[]): unknown {
  let current = root;

  for (const key of keys) {
    if (!isPlainObject(current) || !Object.hasOwn(current, key)) return undefined;

    current = current[key];
  }

  return current;
}

/**
 * Sets an own property, even for the key `__proto__`, which a plain assignment would treat
 * as the prototype and silently drop.
 */
export function setOwn(target: Record<string, unknown>, key: string, value: unknown): void {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });
}

/** Replaces the value at a list of object keys. The path must exist. */
export function setAt(
  root: Record<string, unknown>,
  keys: readonly string[],
  value: unknown,
): void {
  const parent = getAt(root, keys.slice(0, -1)) as Record<string, unknown>;

  setOwn(parent, keys.at(-1)!, value);
}

function describe(value: unknown): string {
  if (value instanceof Date) return 'a Date; use toISOString()';

  if (typeof value === 'object' && value !== null) return value.constructor?.name ?? 'object';

  return typeof value;
}
