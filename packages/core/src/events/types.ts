import type { JsonObject } from '~/canonicalize.ts';
import type { MaskedSecret } from '~/crypto.ts';
import type { QueryOptions, QueryPage } from '~/query/read.ts';
import type { AuditEntryView, ChangesView, Description } from '~/query/view.ts';
import type { AnySchema } from '~/schema.ts';
import type { AuditEntry, EventSource, Hidden } from '~/types.ts';
import type { UpcastPayload } from './define-event.ts';
import type {
  AffectedUserMode,
  CoalesceOptions,
  DenyInput,
  EventDef,
  LogInput,
  StageInput,
} from './inputs.ts';
import type { PrivacyMarker, SecretMarker } from './markers.ts';

/**
 * `T` as a reader gets it, where `Path` is its dot path in the entry: a `pii()` or `sensitive()`
 * field can be `Redacted`, a `secret()` field is its `MaskedSecret`. Arrays and dates are
 * leaves, as in `PrivacyPath`.
 */
export type ReadValue<T, P, Path extends string> = Path extends keyof P
  ? P[Path] extends SecretMarker
    ? MaskedSecret
    : Hidden<T>
  : T extends readonly unknown[] | Date
    ? T
    : T extends object
      ? string extends keyof T
        ? RecordReadValue<T, P, Extract<keyof P, `${Path}.${string}`>>
        : { [K in keyof T]: ReadValue<T[K], P, `${Path}.${K & string}`> }
      : T;

/**
 * A record's values when a marker names one of its keys: the key is not in the type, so any
 * value may be the marked one.
 */
type RecordReadValue<T, P, Marked> = [Marked] extends [never]
  ? T
  : {
      [K in keyof T]:
        | Hidden<T[K]>
        | (Marked extends keyof P
            ? P[Marked] extends SecretMarker
              ? MaskedSecret
              : never
            : never);
    };

/** An event's entries as `Event.query()` returns them. */
export type TypedView<D extends EventDef> = AuditEntryView<
  [D['changes']] extends [never]
    ? null
    : ChangesView<ReadValue<D['changes'], D['privacy'], 'changes'>> | null,
  [D['metadata']] extends [never] ? JsonObject : ReadValue<D['metadata'], D['privacy'], 'metadata'>
>;

/** What every event has, whatever its types. */
export interface EventHandle {
  readonly action: string;
  readonly options: EventOptionsRuntime;
}

export interface AuditEvent<D extends EventDef = EventDef> extends EventHandle {
  readonly action: D['action'];
  log(input: LogInput<D>): Promise<AuditEntry>;
  deny(input: DenyInput<D>): Promise<AuditEntry>;
  stage(input: StageInput<D>): Promise<StagedEntry>;
  /** This event's entries only, with `changes` and `metadata` typed. */
  query(options?: QueryOptions): Promise<QueryPage<TypedView<D>>>;
  /**
   * The same event, with your own label, description or retention tier. It keeps the action
   * name, schemas and privacy markers, so entries already stored still mean the same thing.
   * Register it in place of this one (or beside it: yours wins); `log()` on either writes
   * through yours.
   */
  extend(options: ExtendOptions<D>): AuditEvent<D>;
}

/** What `describe` gets: the read view, without the event's `secret()` fields. */
type DescribeView<D extends EventDef> = D extends { describeInput: infer V } ? V : TypedView<D>;

/** What `Event.extend()` may change. */
export interface ExtendOptions<D extends EventDef = EventDef> {
  /** Merged with the event's labels: yours wins for a locale both have. */
  label?: Partial<Record<string, string>>;
  /**
   * Merged with the event's descriptions. `base` is the event's own sentence in that language,
   * to build on: `` (e, base) => d`${base} (ticket ${e.metadata.ticket})` ``.
   */
  describe?: Partial<Record<string, (entry: DescribeView<D>, base: Description) => Description>>;
  /** The retention tier, in place of the event's. */
  tier?: string;
}

/** An event's options, with every default filled in. */
export interface EventOptionsRuntime {
  version: number;
  source: EventSource;
  target: string | undefined;
  affectedUser: AffectedUserMode;
  changes: AnySchema | undefined;
  metadata: AnySchema | undefined;
  privacy: Readonly<Record<string, PrivacyMarker>>;
  tier: string | undefined;
  /** For an access event: how long one actor's views of one person count as one, in minutes. */
  access: { windowMinutes: number } | null;
  coalesce: { key: CoalesceOptions['key']; after: number; windowMs: number } | null;
  standalone: boolean;
  targetIsPerson: boolean;
  /** From each older version to the next. */
  upcast: Readonly<Record<number, (old: UpcastPayload) => UpcastPayload>>;
  /** A description per locale. */
  describe: Readonly<Record<string, (entry: AuditEntryView) => Description>>;
  /** A short name per locale. */
  label: Readonly<Record<string, string>>;
}

/** A validated entry, not yet written. Pass it to `audit.logLinked()` or `audit.logBatch()`. */
export interface StagedEntry {
  readonly event: EventHandle;
  readonly input: Readonly<Record<string, unknown>>;
}
