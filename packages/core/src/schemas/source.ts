import * as v from 'valibot';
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

export interface PresetsInputValue {
  locale?: string;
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

const MAX_LIMIT = 1000;

/** A FilterAst or a filter string, normalized to a FilterAst. */
const Filter = v.pipe(
  v.unknown(),
  v.rawTransform((context) => {
    try {
      return normalizeFilter(context.dataset.value as FilterAst | string);
    } catch (error) {
      context.addIssue({
        message: error instanceof AuditValidationError ? error.message : 'Bad filter',
      });

      return context.NEVER;
    }
  }),
);

const Text = v.pipe(v.string(), v.nonEmpty('Expected a non-empty string'));
const Pii = v.picklist(['mask', 'decrypt']);
const Destination = v.object({
  type: v.string(),
  config: v.record(v.string(), v.unknown()),
});

/**
 * Unknown keys are reported, so a typo is not silently ignored. Keys left out stay out of the
 * output.
 */
function input<T>(entries: v.ObjectEntries): StandardSchemaV1<unknown, T> {
  return v.strictObject(entries) as unknown as StandardSchemaV1<unknown, T>;
}

/** `AuditSource.query` input. The filter may be a FilterAst or a filter string. */
export const QueryInput = input<QueryInputValue>({
  filter: v.optional(Filter, {}),
  cursor: v.nullish(v.string()),
  limit: v.optional(
    v.pipe(
      v.number(),
      v.safeInteger(),
      v.minValue(1),
      v.maxValue(MAX_LIMIT, `Expected a whole number from 1 to ${MAX_LIMIT}`),
    ),
  ),
  locale: v.optional(Text),
});

/** `AuditSource.export` input. */
export const ExportInput = input<ExportInputValue>({
  filter: v.optional(Filter, {}),
  format: v.picklist(['csv', 'ndjson']),
  locale: v.optional(Text),
});

/** `AuditSource.presets` input. */
export const PresetsInput = input<PresetsInputValue>({ locale: v.optional(Text) });

/** The input of a stream action that only names the stream: pause, resume, remove, test. */
export const StreamIdInput = input<StreamIdInputValue>({ id: Text });

export const CreateStreamInput = input<CreateStreamInputValue>({
  destination: Destination,
  filter: v.optional(Filter),
  pii: v.optional(Pii),
  from: v.optional(v.picklist(['now', 'start'])),
});

export const UpdateStreamInput = input<UpdateStreamInputValue>({
  id: Text,
  destination: v.optional(Destination),
  /** `null` removes the filter. */
  filter: v.optional(v.nullable(Filter)),
  pii: v.optional(Pii),
});
