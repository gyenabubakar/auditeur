import { AuditFilterError, AuditValidationError } from '~/errors.ts';
import type { FilterProblem } from '~/errors.ts';
import type { ActorType, Outcome } from '~/types.ts';

/** A time range on when the entry happened: `gte` included, `lt` not. Both in UTC. */
export interface TimeRange {
  gte?: string;
  lt?: string;
}

/**
 * Which entries to read. Several values for one key mean OR; different keys mean AND. It is
 * plain data, so it can cross from a browser to a server, or be stored.
 */
export interface FilterAst {
  /** Actor id, or email (searched through the subject directory). */
  actor?: string[];
  actorType?: ActorType[];
  /** An action, or a category with `*`, such as `member.*`. */
  action?: string[];
  outcome?: Outcome[];
  /** Affected user id, or email. */
  affectedUser?: string[];
  /** A target type (`member`) or a target id. */
  target?: string[];
  /** A field that changed. */
  changed?: string[];
  /** ISO 3166-1 alpha-2, such as `GH`. */
  country?: string[];
  requestId?: string[];
  /** The agent tool call that wrote the entry. */
  call?: string[];
  /** An agent's id. */
  agent?: string[];
  /** An agent's name, which can be a claim by the client: use `agent` to be sure. */
  agentName?: string[];
  created?: TimeRange[];
  sealed?: boolean;
}

/**
 * The plain-object form: single values may be given without an array, and `created` takes the
 * text a `created:` filter takes (`2026-03`, `>=2026-01-01`) as well as ranges.
 */
export type FilterInput = {
  [K in keyof FilterAst]?: FilterAst[K] extends (infer V)[] | undefined
    ? K extends 'created'
      ? V | string | readonly (V | string)[]
      : V | readonly V[]
    : FilterAst[K];
};

const ACTOR_TYPES: readonly ActorType[] = [
  'user',
  'api_key',
  'system',
  'agent',
  'impersonation',
  'anonymous',
];
const OUTCOMES: readonly Outcome[] = ['allowed', 'denied'];

/** String keys, as written in a filter, and the AST key each fills. */
const KEYS = {
  actor: 'actor',
  actor_type: 'actorType',
  action: 'action',
  outcome: 'outcome',
  affected_user: 'affectedUser',
  target: 'target',
  changed: 'changed',
  country: 'country',
  request_id: 'requestId',
  call: 'call',
  agent: 'agent',
  agent_name: 'agentName',
  created: 'created',
  sealed: 'sealed',
} as const satisfies Record<string, keyof FilterAst>;

/** A key as written in a filter string, such as `actor_type`. */
export type StringKey = keyof typeof KEYS;

const STRING_KEY_OF = Object.fromEntries(
  Object.entries(KEYS).map((entry) => [entry[1], entry[0]]),
) as Record<keyof FilterAst, StringKey>;

/** The keys a filter string can use, without the colon, for autocomplete. */
export const FILTER_KEYS = Object.keys(KEYS) as readonly StringKey[];

/** The only values the keys with a fixed set of values accept, for autocomplete. */
export const FILTER_VALUES: Readonly<Partial<Record<StringKey, readonly string[]>>> = {
  actor_type: ACTOR_TYPES,
  outcome: OUTCOMES,
  sealed: ['true', 'false'],
};

const VALID_KEYS = FILTER_KEYS.map((key) => `${key}:`).join(', ');

/**
 * Parses a filter such as `action:member.* outcome:denied created:2026-03`. There is no free
 * text: a bare word is an error that lists the keys. Quote a value with spaces:
 * `actor:"CI deploy key"`.
 */
export function parseFilter(text: string): FilterAst {
  const ast: FilterAst = {};

  for (const token of tokens(text)) {
    const colon = token.indexOf(':');

    if (colon <= 0) {
      throw new AuditFilterError(
        `"${token}" is not a filter. There is no free-text search: use key:value, with one of ${VALID_KEYS}`,
        { code: 'notAFilter', token },
      );
    }

    const key = token.slice(0, colon);
    const value = unquote(token.slice(colon + 1));

    if (!Object.hasOwn(KEYS, key)) {
      throw new AuditFilterError(`Unknown filter key "${key}:". Use one of ${VALID_KEYS}`, {
        code: 'unknownKey',
        key,
      });
    }

    if (value === '') {
      throw new AuditFilterError(`${key}: needs a value`, { code: 'noValue', key });
    }

    add(ast, KEYS[key as StringKey], value);
  }

  return ast;
}

/** The filter in its plain-object form, checked and with every value in an array. */
export function normalizeFilter(input: FilterInput | FilterAst | string): FilterAst {
  if (typeof input === 'string') return parseFilter(input);

  if (typeof input !== 'object' || input === null) {
    throw new AuditValidationError('A filter is a string, a FilterAst or a plain object');
  }

  const ast: FilterAst = {};

  for (const [key, given] of Object.entries(input)) {
    if (given === undefined) continue;

    if (!Object.hasOwn(STRING_KEY_OF, key)) {
      throw new AuditValidationError(`Unknown filter key "${key}"`);
    }

    const name = key as keyof FilterAst;

    if (name === 'sealed') {
      if (typeof given !== 'boolean') {
        throw new AuditValidationError('sealed must be true or false');
      }

      ast.sealed = given;
      continue;
    }

    for (const value of Array.isArray(given) ? given : [given]) {
      if (name === 'created' && typeof value === 'object' && value !== null) {
        (ast.created ??= []).push(checkRange(value as TimeRange));
      } else if (typeof value === 'string') {
        add(ast, name, value);
      } else {
        throw new AuditValidationError(`${STRING_KEY_OF[name]}: values are strings`);
      }
    }
  }

  return ast;
}

/** The filter as text that `parseFilter` reads back to the same AST. */
export function formatFilter(ast: FilterAst): string {
  const parts: string[] = [];

  for (const [key, values] of Object.entries(ast) as [keyof FilterAst, unknown][]) {
    if (values === undefined) continue;

    const name = STRING_KEY_OF[key];

    if (key === 'sealed') {
      parts.push(`${name}:${String(values)}`);
      continue;
    }

    for (const value of values as (string | TimeRange)[]) {
      parts.push(`${name}:${typeof value === 'string' ? quote(value) : formatRange(value)}`);
    }
  }

  return parts.join(' ');
}

/** Builds a filter one key at a time. `filter().action('member.*').outcome('denied')` */
export class FilterBuilder {
  readonly ast: FilterAst = {};

  actor(...values: string[]): this {
    return this.with('actor', values);
  }

  actorType(...values: ActorType[]): this {
    return this.with('actorType', values);
  }

  action(...values: string[]): this {
    return this.with('action', values);
  }

  outcome(...values: Outcome[]): this {
    return this.with('outcome', values);
  }

  affectedUser(...values: string[]): this {
    return this.with('affectedUser', values);
  }

  target(...values: string[]): this {
    return this.with('target', values);
  }

  changed(...values: string[]): this {
    return this.with('changed', values);
  }

  country(...values: string[]): this {
    return this.with('country', values);
  }

  requestId(...values: string[]): this {
    return this.with('requestId', values);
  }

  call(...values: string[]): this {
    return this.with('call', values);
  }

  agent(...values: string[]): this {
    return this.with('agent', values);
  }

  agentName(...values: string[]): this {
    return this.with('agentName', values);
  }

  /** `2026-03`, `2026-03-12`, `2026-03-01..2026-03-15`, `>=2026-03-01`, or a `TimeRange`. */
  created(...values: (string | TimeRange)[]): this {
    for (const value of values) {
      if (typeof value === 'string') add(this.ast, 'created', value);
      else (this.ast.created ??= []).push(checkRange(value));
    }

    return this;
  }

  sealed(value = true): this {
    this.ast.sealed = value;

    return this;
  }

  private with(key: keyof FilterAst, values: readonly string[]): this {
    for (const value of values) add(this.ast, key, value);

    return this;
  }
}

export function filter(): FilterBuilder {
  return new FilterBuilder();
}

function badValue(
  message: string,
  key: Extract<FilterProblem, { code: 'badValue' }>['key'],
  value: string,
): AuditFilterError {
  return new AuditFilterError(message, { code: 'badValue', key, value });
}

function add(ast: FilterAst, key: keyof FilterAst, value: string): void {
  // No id, action or email holds one, and a newline would break the lines an export writes.
  // oxlint-disable-next-line no-control-regex -- the point is to find control characters
  if (/[\u0000-\u001f\u007f]/.test(value)) {
    throw new AuditFilterError(`${STRING_KEY_OF[key]}: values cannot hold control characters`, {
      code: 'controlCharacters',
      key: STRING_KEY_OF[key],
    });
  }

  switch (key) {
    case 'sealed':
      if (value !== 'true' && value !== 'false') {
        throw badValue(`sealed: is true or false, not "${value}"`, 'sealed', value);
      }

      ast.sealed = value === 'true';

      return;

    case 'created':
      (ast.created ??= []).push(parseCreated(value));

      return;

    case 'actorType':
      if (!(ACTOR_TYPES as readonly string[]).includes(value)) {
        throw badValue(
          `actor_type: is one of ${ACTOR_TYPES.join(', ')}, not "${value}"`,
          'actor_type',
          value,
        );
      }

      break;

    case 'outcome':
      if (!(OUTCOMES as readonly string[]).includes(value)) {
        throw badValue(`outcome: is allowed or denied, not "${value}"`, 'outcome', value);
      }

      break;

    case 'country':
      if (!/^[A-Z]{2}$/.test(value)) {
        throw badValue(
          `country: is two capital letters, like GH, not "${value}"`,
          'country',
          value,
        );
      }

      break;

    case 'action':
      if (!/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)*(\.\*)?$/.test(value) && value !== '*') {
        throw badValue(
          `action: is an action like member.role_updated, or a category like member.*, not "${value}"`,
          'action',
          value,
        );
      }

      break;

    default:
      break;
  }

  const list = (ast[key] ??= []) as string[];

  if (!list.includes(value)) list.push(value);
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MONTH = /^\d{4}-\d{2}$/;
const YEAR = /^\d{4}$/;
/** RFC 3339 with a zone, so a time never depends on the server's own zone. */
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/;

/** `created:` values become a range on the UTC calendar. */
function parseCreated(value: string): TimeRange {
  const range = value.indexOf('..');

  if (range !== -1) {
    const from = value.slice(0, range);
    const to = value.slice(range + 2);

    return checkRange({
      ...(from === '' ? {} : { gte: period(from).gte }),
      ...(to === '' ? {} : { lt: period(to).lt }),
    });
  }

  const comparison = /^(>=|<=|>|<)(.+)$/.exec(value);

  if (comparison !== null) {
    const bounds = period(comparison[2]!);

    switch (comparison[1]) {
      case '>=':
        return { gte: bounds.gte };

      case '>':
        return { gte: bounds.lt };

      case '<':
        return { lt: bounds.gte };

      default:
        return { lt: bounds.lt };
    }
  }

  return period(value);
}

/** The whole period a date names: a year, a month, a day, or one instant. */
function period(value: string): Required<TimeRange> {
  let start: Date;
  let end: Date;

  if (YEAR.test(value)) {
    start = new Date(`${value}-01-01T00:00:00.000Z`);
    end = new Date(Date.UTC(start.getUTCFullYear() + 1, 0, 1));
  } else if (MONTH.test(value)) {
    start = new Date(`${value}-01T00:00:00.000Z`);
    end = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1));
  } else if (DAY.test(value)) {
    start = new Date(`${value}T00:00:00.000Z`);
    end = new Date(start.getTime() + 24 * 60 * 60_000);
  } else if (INSTANT.test(value)) {
    start = new Date(value);
    end = new Date(start.getTime() + 1);
  } else {
    start = new Date(Number.NaN);
    end = start;
  }

  if (Number.isNaN(start.getTime()) || !sameCalendarDate(value, start)) {
    throw badValue(
      `created: takes 2026, 2026-03, 2026-03-12, a time, a range like a..b, or >=a, not "${value}"`,
      'created',
      value,
    );
  }

  return { gte: start.toISOString(), lt: end.toISOString() };
}

/** Refuses dates that roll over, such as 2026-02-30. */
function sameCalendarDate(value: string, date: Date): boolean {
  if (!DAY.test(value)) return true;

  return date.toISOString().startsWith(value);
}

function checkRange(range: TimeRange): TimeRange {
  const out: TimeRange = {};

  for (const bound of ['gte', 'lt'] as const) {
    const value = range[bound];

    if (value === undefined) continue;

    const time = parseTime(value);

    if (Number.isNaN(time)) {
      throw new AuditValidationError(
        `created.${bound} is a date (2026-03-01) or an RFC 3339 time with a zone`,
      );
    }

    out[bound] = new Date(time).toISOString();
  }

  if (out.gte !== undefined && out.lt !== undefined && out.gte >= out.lt) {
    throw new AuditFilterError(`created: ${out.gte} is not before ${out.lt}`, {
      code: 'emptyRange',
      from: out.gte,
      to: out.lt,
    });
  }

  return out;
}

/** A date alone is midnight UTC; anything else must be RFC 3339 with a zone. NaN if neither. */
function parseTime(value: unknown): number {
  if (typeof value !== 'string' || !(DAY.test(value) || INSTANT.test(value))) return Number.NaN;

  return Date.parse(DAY.test(value) ? `${value}T00:00:00.000Z` : value);
}

/**
 * `gte..last`, where `last` is the last millisecond in the range: `a..b` includes all of `b`,
 * so the end written is one millisecond before `lt`.
 */
function formatRange(range: TimeRange): string {
  const last = range.lt === undefined ? '' : new Date(Date.parse(range.lt) - 1).toISOString();

  return `${range.gte ?? ''}..${last}`;
}

/** Splits on spaces outside double quotes. A backslash keeps the next character as is. */
function tokens(text: string): string[] {
  const found: string[] = [];
  let current = '';
  let quoted = false;
  let escaped = false;

  for (const char of text.trim()) {
    if (escaped) {
      current += char;
      escaped = false;
      continue;
    }

    if (char === '\\' && quoted) {
      current += char;
      escaped = true;
      continue;
    }

    if (char === '"') quoted = !quoted;

    if (/\s/.test(char) && !quoted) {
      if (current !== '') found.push(current);

      current = '';
    } else {
      current += char;
    }
  }

  if (quoted) {
    throw new AuditFilterError('A quoted filter value is not closed', { code: 'unclosedQuote' });
  }

  if (current !== '') found.push(current);

  return found;
}

function unquote(value: string): string {
  if (value.startsWith('"') && value.endsWith('"') && value.length >= 2) {
    return value.slice(1, -1).replaceAll('\\"', '"');
  }

  return value;
}

function quote(value: string): string {
  return /[\s"]/.test(value) ? `"${value.replaceAll('"', '\\"')}"` : value;
}
