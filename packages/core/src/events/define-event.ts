import { AuditConfigError } from '~/errors.ts';
import { inLocale, plainSentence } from '~/query/describe.ts';
import type { JsonObject } from '~/canonicalize.ts';
import type { AuditEntryView, ChangesView, Description } from '~/query/view.ts';
import type { AnySchema, SchemaInput, SchemaOutput } from '~/schema.ts';
import type { Changes, EventSource } from '~/types.ts';
import { boundInstance, setBase } from './registry.ts';
import type { AffectedUserMode, CoalesceOptions } from './inputs.ts';
import type { PrivacyMarker, SecretMarker } from './markers.ts';
import type { PrivacyPath } from './paths.ts';
import type { AuditEvent, EventOptionsRuntime, ExtendOptions, ReadValue } from './types.ts';

type OutputOf<S> = S extends AnySchema ? SchemaOutput<S> : never;

/** With no valid paths, an empty object type would accept any key, so refuse every key. */
type PrivacyMap<P extends string> = [P] extends [never]
  ? Record<string, never>
  : { [K in P]?: PrivacyMarker };

/** The top-level fields under `root` that a `secret()` marker covers, in whole or in part. */
type SecretFields<P, Root extends string> = {
  [K in keyof P & string]-?: P[K] extends SecretMarker
    ? K extends `${Root}.${infer Rest}`
      ? Rest extends `${infer Head}.${string}`
        ? Head
        : Rest
      : never
    : never;
}[keyof P & string];

type WithoutSecrets<T, Fields extends string> = [T] extends [never]
  ? never
  : T extends object
    ? Omit<T, Fields>
    : T;

/**
 * What `describe` receives: the read view, with every `secret()` field left out of `changes`
 * and `metadata`, so using one is a compile error.
 */
export type DescribeInput<C, M, P> = AuditEntryView<
  [C] extends [never]
    ? null
    : ChangesView<ReadValue<WithoutSecrets<C, SecretFields<P, 'changes'>>, P, 'changes'>> | null,
  [M] extends [never]
    ? JsonObject
    : ReadValue<WithoutSecrets<M, SecretFields<P, 'metadata'>>, P, 'metadata'>
>;

/** What an upcast gets and returns: the parts of an entry whose shape changes by version. */
export interface UpcastPayload {
  changes: Changes | null;
  metadata: JsonObject;
}

export interface EventOptions<
  C extends AnySchema | undefined,
  M extends AnySchema | undefined,
  T extends string | undefined,
  U extends AffectedUserMode,
  S extends EventSource,
  A extends boolean,
> {
  /** Bump when the payload's shape changes. Defaults to 1. */
  version?: number;
  /** `external` events record when the thing happened, as `occurredAt`. */
  source?: S;
  /** The target's type, such as `member`. The snapshot is passed at log time. */
  target?: T;
  /**
   * The target is a person, such as a member: its name is personal data, encrypted under
   * that person's key (their id is the target id), so erasing them hides it.
   */
  targetIsPerson?: T extends string ? boolean : never;
  affectedUser?: U;
  changes?: C;
  metadata?: M;
  privacy?: PrivacyMap<PrivacyPath<OutputOf<C>, OutputOf<M>>>;
  /** The retention tier. */
  tier?: string;
  /**
   * Someone looked at personal data, such as a profile. Views by one actor of one person are
   * logged once per window: `true` for 15 minutes, or `{ windowMinutes }`. Log views of
   * personal data only; other page views are telemetry, not audit.
   */
  access?: boolean | { windowMinutes: number };
  /**
   * For floods, such as failed logins: past the first `after` entries with the same key in a
   * window (`10m`, `1h`), only a counter goes up, and when the window ends one
   * `audit_log.coalesced` entry records the exact count. Never sampling: every attempt is
   * counted. Opt in only where a flood of identical entries says nothing more than its count.
   */
  coalesce?: CoalesceOptions;
  /** For events with no surrounding write, such as a failed login: `tx` becomes optional. */
  standalone?: A;
  /**
   * Turns entries of an older version into the current shape when they are read. One function
   * per old version, from it to the next: `{ 1: (v1) => v2 }`. Stored entries never change.
   */
  upcast?: Record<number, (old: UpcastPayload) => UpcastPayload>;
}

const ACTION_PATTERN = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/;

const RESERVED_CATEGORIES = ['audit_log'];

/** `data.*` is shared: apps define `data.exported`, auditeur writes these two. */
const RESERVED_ACTIONS = ['data.erased', 'data.redacted'];

const PRESENT_TENSE = new Set([
  'add',
  'create',
  'delete',
  'disable',
  'enable',
  'invite',
  'join',
  'login',
  'remove',
  'revoke',
  'update',
  'view',
]);

/**
 * One of auditeur's own events (`audit_log.*`, `data.erased`, `data.redacted`), which apps
 * cannot define. Only an instance writes them, through its own write path, so `Event.log()` is
 * refused.
 */
export function defineInternalEvent(
  action: string,
  options: Omit<Parameters<typeof runtimeOptions>[1], 'privacy'> & {
    // The metadata schema accepts anything, so the paths cannot be typed.
    privacy?: Record<string, PrivacyMarker>;
    label?: Partial<Record<string, string>>;
  },
): AuditEvent {
  function refuse(): never {
    throw new AuditConfigError(`${action} is written by auditeur itself`);
  }

  return {
    action,
    options: runtimeOptions(action, options as Parameters<typeof runtimeOptions>[1]),
    log: async () => refuse(),
    deny: async () => refuse(),
    stage: async () => refuse(),
    query: async () => refuse(),
    extend: () => refuse(),
  } as AuditEvent;
}

/** Defines an audit event once, with its schemas and privacy markers. */
export function defineEvent<
  const Action extends string,
  C extends AnySchema | undefined = undefined,
  M extends AnySchema | undefined = undefined,
  T extends string | undefined = undefined,
  U extends AffectedUserMode = 'none',
  S extends EventSource = 'internal',
  A extends boolean = false,
  const P extends PrivacyMap<PrivacyPath<OutputOf<C>, OutputOf<M>>> = Record<never, never>,
>(
  action: Action,
  options: EventOptions<C, M, T, U, S, A> & {
    privacy?: P;
    /**
     * A short name per locale, such as `{ en: 'Role changed' }`, for a column or a title.
     * Without one for the locale read in, English is used, else a name made from the action.
     */
    label?: Partial<Record<string, string>>;
    /**
     * A sentence per locale, rendered when the entry is read, never stored. Build it with
     * the `d` tag, so the actor and target stay parts a UI can link.
     */
    describe?: Partial<
      Record<string, (entry: DescribeInput<OutputOf<C>, OutputOf<M>, P>) => Description>
    >;
  } = {},
): AuditEvent<{
  action: Action;
  changes: OutputOf<C>;
  metadata: OutputOf<M>;
  metadataInput: M extends AnySchema ? SchemaInput<M> : never;
  target: T;
  affectedUser: U;
  source: S;
  standalone: A;
  privacy: P;
  describeInput: DescribeInput<OutputOf<C>, OutputOf<M>, P>;
}> {
  checkAction(action);

  return handleOf(
    action,
    runtimeOptions(action, options as Parameters<typeof runtimeOptions>[1]),
  ) as never;
}

function handleOf(action: string, options: EventOptionsRuntime): AuditEvent {
  const event: AuditEvent = {
    action,
    options,
    log: async (input) => boundInstance(event).log(event, input),
    deny: async (input) => boundInstance(event).deny(event, input),
    stage: async (input) => boundInstance(event).stage(event, input),
    query: async (input) => boundInstance(event).query(event, input) as never,
    extend: (more) => extendEvent(event, more as ExtendOptions),
  };

  return event;
}

const EXTENDABLE = new Set(['label', 'describe', 'tier']);

type Render = EventOptionsRuntime['describe'][string];

/** A base sentence that cannot be said, such as one missing a value, is the plain sentence. */
function baseSentence(entry: Parameters<Render>[0], before: Render | undefined): Description {
  if (before === undefined) return plainSentence(entry);

  try {
    return before(entry);
  } catch {
    return plainSentence(entry);
  }
}

function extendEvent(base: AuditEvent, options: ExtendOptions): AuditEvent {
  const { action } = base;
  const others = Object.keys(options).filter((key) => !EXTENDABLE.has(key));

  if (others.length > 0) {
    throw new AuditConfigError(
      `${action}: extend() changes only label, describe and tier, not ${others.join(', ')}. ` +
        'For other fields, define your own event.',
    );
  }

  const own = base.options;
  const describe: Record<string, Render> = {};

  for (const [locale, render] of Object.entries(checkedDescribe(action, options.describe))) {
    const before = inLocale(own.describe, locale);

    describe[locale] = (entry) => render(entry as never, baseSentence(entry, before));
  }

  const event = handleOf(action, {
    ...own,
    label: { ...own.label, ...checkedLabel(action, options.label) },
    describe: { ...own.describe, ...describe },
    tier: options.tier ?? own.tier,
  });

  setBase(event, base);

  return event;
}

function checkedDescribe(
  action: string,
  describe: Record<string, unknown> | undefined,
): Record<string, (entry: never, base: Description) => Description> {
  for (const [locale, render] of Object.entries(describe ?? {})) {
    if (typeof render !== 'function') {
      throw new AuditConfigError(`${action}: describe.${locale} must be a function`);
    }
  }

  return (describe ?? {}) as Record<string, (entry: never, base: Description) => Description>;
}

function checkedLabel(
  action: string,
  label: Record<string, unknown> | undefined,
): Record<string, string> {
  for (const [locale, text] of Object.entries(label ?? {})) {
    if (typeof text !== 'string' || text.trim() === '') {
      throw new AuditConfigError(`${action}: label.${locale} must be a text, not empty`);
    }
  }

  return (label ?? {}) as Record<string, string>;
}

function checkAction(action: string): void {
  if (!ACTION_PATTERN.test(action)) {
    throw new AuditConfigError(
      `Action "${action}" must be "category.operation" in lower snake case, like member.role_updated`,
    );
  }

  const category = action.slice(0, action.indexOf('.'));

  if (RESERVED_CATEGORIES.includes(category)) {
    throw new AuditConfigError(`The "${category}.*" actions are reserved for auditeur itself`);
  }

  if (RESERVED_ACTIONS.includes(action)) {
    throw new AuditConfigError(`The "${action}" action is reserved for auditeur itself`);
  }

  const lastWord = action.split(/[._]/).at(-1) ?? '';

  if (PRESENT_TENSE.has(lastWord)) {
    console.warn(`auditeur: action "${action}" should be in the past tense, like "${action}d"`);
  }
}

function runtimeOptions(
  action: string,
  options: EventOptions<
    AnySchema | undefined,
    AnySchema | undefined,
    string | undefined,
    AffectedUserMode,
    EventSource,
    boolean
  >,
): EventOptionsRuntime {
  const version = options.version ?? 1;

  if (!Number.isSafeInteger(version) || version < 1) {
    throw new AuditConfigError(`${action}: version must be a whole number of 1 or more`);
  }

  const privacy: Record<string, PrivacyMarker> = { ...options.privacy };

  for (const path of Object.keys(privacy)) checkPrivacyPath(action, path, options);

  if (options.targetIsPerson === true && options.target === undefined) {
    throw new AuditConfigError(`${action}: targetIsPerson needs a target`);
  }

  // Views are counted once per actor and person (or target): with neither, every view in a
  // window would fold into one.
  if (
    options.access !== undefined &&
    options.access !== false &&
    options.target === undefined &&
    (options.affectedUser ?? 'none') === 'none'
  ) {
    throw new AuditConfigError(`${action}: access needs an affectedUser or a target`);
  }

  const upcast = options.upcast ?? {};

  for (const [from, step] of Object.entries(upcast)) {
    const old = Number(from);

    if (!Number.isSafeInteger(old) || old < 1 || old >= version || typeof step !== 'function') {
      throw new AuditConfigError(
        `${action}: upcast keys are older versions (1 to ${version - 1}), each with a function`,
      );
    }
  }

  const { describe, label } = options as {
    describe?: Record<string, unknown>;
    label?: Record<string, unknown>;
  };

  return {
    upcast,
    describe: checkedDescribe(action, describe) as EventOptionsRuntime['describe'],
    label: checkedLabel(action, label),
    version,
    source: options.source ?? 'internal',
    target: options.target,
    affectedUser: options.affectedUser ?? 'none',
    changes: options.changes,
    metadata: options.metadata,
    privacy,
    tier: options.tier,
    access: accessOf(action, options.access),
    coalesce: coalesceOf(action, options.coalesce),
    standalone: options.standalone ?? false,
    targetIsPerson: options.targetIsPerson ?? false,
  };
}

const ACCESS_WINDOW_MINUTES = 15;

function accessOf(
  action: string,
  access: boolean | { windowMinutes: number } | undefined,
): EventOptionsRuntime['access'] {
  if (access === undefined || access === false) return null;

  const windowMinutes = access === true ? ACCESS_WINDOW_MINUTES : access.windowMinutes;

  if (!Number.isSafeInteger(windowMinutes) || windowMinutes < 1) {
    throw new AuditConfigError(
      `${action}: access.windowMinutes must be a whole number of 1 or more`,
    );
  }

  return { windowMinutes };
}

const COALESCE_WINDOW = /^([1-9]\d{0,4})(s|m|h)$/;
const WINDOW_UNIT_MS = { s: 1000, m: 60_000, h: 3_600_000 } as const;

function coalesceOf(
  action: string,
  coalesce: CoalesceOptions | undefined,
): EventOptionsRuntime['coalesce'] {
  if (coalesce === undefined) return null;

  if (typeof coalesce.key !== 'function') {
    throw new AuditConfigError(`${action}: coalesce.key must be a function`);
  }

  if (!Number.isSafeInteger(coalesce.after) || coalesce.after < 1) {
    throw new AuditConfigError(`${action}: coalesce.after must be a whole number of 1 or more`);
  }

  const match = COALESCE_WINDOW.exec(String(coalesce.window));

  if (match === null) {
    throw new AuditConfigError(
      `${action}: coalesce.window "${String(coalesce.window)}" is not a duration such as 30s, 10m or 1h`,
    );
  }

  return {
    key: coalesce.key,
    after: coalesce.after,
    windowMs: Number(match[1]) * WINDOW_UNIT_MS[match[2] as keyof typeof WINDOW_UNIT_MS],
  };
}

interface SchemaSlots {
  changes?: unknown;
  metadata?: unknown;
}

function checkPrivacyPath(action: string, path: string, options: SchemaSlots): void {
  const [root, ...rest] = path.split('.');
  const schema = root === 'changes' || root === 'metadata' ? options[root] : undefined;

  if (schema === undefined || rest.length === 0 || rest.some((key) => key === '')) {
    throw new AuditConfigError(
      `${action}: privacy path "${path}" must name a field of the event's changes or metadata`,
    );
  }
}
