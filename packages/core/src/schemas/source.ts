import type { StandardSchemaV1 } from '@standard-schema/spec';
import { AuditValidationError } from '~/errors.ts';
import { normalizeFilter } from '~/query/filter.ts';
import type { FilterAst } from '~/query/filter.ts';

export interface QueryInputValue {
  filter: FilterAst;
  cursor?: string | null;
  limit?: number;
  locale?: string;
}

export interface ExportInputValue {
  filter: FilterAst;
  format: 'csv' | 'ndjson';
  locale?: string;
}

/** A destination as data: a built-in type such as `webhook`, or one of the app's own. */
export interface DestinationInput {
  type: string;
  config: Record<string, unknown>;
}

export interface StreamIdInputValue {
  id: string;
}

export interface CreateStreamInputValue {
  destination: DestinationInput;
  filter?: FilterAst;
  pii?: 'mask' | 'decrypt';
  from?: 'now' | 'start';
}

export interface UpdateStreamInputValue {
  id: string;
  destination?: DestinationInput;
  /** `null` removes the filter: every entry is sent. */
  filter?: FilterAst | null;
  pii?: 'mask' | 'decrypt';
}

type Issues = StandardSchemaV1.Issue[];

class Fields {
  readonly issues: Issues = [];

  constructor(readonly input: Record<string, unknown>) {}

  fail(key: string, message: string): undefined {
    this.issues.push({ message, path: [key] });

    return undefined;
  }

  /** Reports keys the input should not have, so a typo is not silently ignored. */
  only(keys: readonly string[]): void {
    for (const key of Object.keys(this.input)) {
      if (!keys.includes(key)) this.fail(key, `Unknown key "${key}"`);
    }
  }

  text(key: string, required: boolean): string | undefined {
    const value = this.input[key];

    if (value === undefined && !required) return undefined;

    return typeof value === 'string' && value !== ''
      ? value
      : this.fail(key, `${key} must be a non-empty string`);
  }

  oneOf<T extends string>(key: string, values: readonly T[], required: boolean): T | undefined {
    const value = this.input[key];

    if (value === undefined && !required) return undefined;

    return values.includes(value as T)
      ? (value as T)
      : this.fail(key, `${key} must be one of ${values.join(', ')}`);
  }

  filter(key: string): FilterAst | undefined {
    const value = this.input[key];

    if (value === undefined) return undefined;

    try {
      return normalizeFilter(value as FilterAst | string);
    } catch (error) {
      return this.fail(key, error instanceof AuditValidationError ? error.message : 'Bad filter');
    }
  }

  destination(key: string, required: boolean): DestinationInput | undefined {
    const value = this.input[key];

    if (value === undefined && !required) return undefined;

    if (!isObject(value) || typeof value.type !== 'string' || !isObject(value.config)) {
      return this.fail(key, `${key} must be { type: string, config: object }`);
    }

    return { type: value.type, config: value.config };
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function schema<T>(
  keys: readonly string[],
  read: (fields: Fields) => T,
): StandardSchemaV1<unknown, T> {
  return {
    '~standard': {
      version: 1,
      vendor: 'auditeur',
      validate(value) {
        if (!isObject(value)) return { issues: [{ message: 'Expected an object' }] };

        const fields = new Fields(value);

        fields.only(keys);

        const output = read(fields);

        return fields.issues.length > 0 ? { issues: fields.issues } : { value: output };
      },
    },
  };
}

/** Drops the keys left `undefined`, so the output has only the keys the input gave. */
function defined<T extends object>(value: { [K in keyof T]-?: T[K] | undefined }): T {
  return Object.fromEntries(Object.entries(value).filter((entry) => entry[1] !== undefined)) as T;
}

const MAX_LIMIT = 1000;
const PII = ['mask', 'decrypt'] as const;

/** `AuditSource.query` input. The filter may be a FilterAst or a filter string. */
export const QueryInput = schema(['filter', 'cursor', 'limit', 'locale'], (fields) => {
  const { cursor, limit } = fields.input;

  if (cursor !== undefined && cursor !== null && typeof cursor !== 'string') {
    fields.fail('cursor', 'cursor must be a string or null');
  }

  if (
    limit !== undefined &&
    (!Number.isSafeInteger(limit) || (limit as number) < 1 || (limit as number) > MAX_LIMIT)
  ) {
    fields.fail('limit', `limit must be a whole number from 1 to ${MAX_LIMIT}`);
  }

  return defined<QueryInputValue>({
    filter: fields.filter('filter') ?? {},
    cursor: cursor as string | null | undefined,
    limit: limit as number | undefined,
    locale: fields.text('locale', false),
  });
});

/** `AuditSource.export` input. */
export const ExportInput = schema(['filter', 'format', 'locale'], (fields) =>
  defined<ExportInputValue>({
    filter: fields.filter('filter') ?? {},
    format: fields.oneOf('format', ['csv', 'ndjson'], true)!,
    locale: fields.text('locale', false),
  }),
);

/** The input of a stream action that only names the stream: pause, resume, remove, test. */
export const StreamIdInput = schema(['id'], (fields) => ({ id: fields.text('id', true)! }));

export const CreateStreamInput = schema(['destination', 'filter', 'pii', 'from'], (fields) =>
  defined<CreateStreamInputValue>({
    destination: fields.destination('destination', true)!,
    filter: fields.filter('filter'),
    pii: fields.oneOf('pii', PII, false),
    from: fields.oneOf('from', ['now', 'start'], false),
  }),
);

export const UpdateStreamInput = schema(['id', 'destination', 'filter', 'pii'], (fields) =>
  defined<UpdateStreamInputValue>({
    id: fields.text('id', true)!,
    destination: fields.destination('destination', false),
    filter: fields.input.filter === null ? null : fields.filter('filter'),
    pii: fields.oneOf('pii', PII, false),
  }),
);
