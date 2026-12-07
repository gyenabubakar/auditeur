import { AuditConfigError } from '../errors.ts';
import { boundInstance } from './registry.ts';
import type { AnySchema, SchemaInput, SchemaOutput } from '../schema.ts';
import type { EventSource } from '../types.ts';
import type { AffectedUserMode } from './inputs.ts';
import type { PrivacyMarker } from './markers.ts';
import type { PrivacyPath } from './paths.ts';
import type { AuditEvent, EventOptionsRuntime } from './types.ts';

type OutputOf<S> = S extends AnySchema ? SchemaOutput<S> : never;

/** With no valid paths, an empty object type would accept any key, so refuse every key. */
type PrivacyMap<P extends string> = [P] extends [never]
  ? Record<string, never>
  : { [K in P]?: PrivacyMarker };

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
  /** For events with no surrounding write, such as a failed login: `tx` becomes optional. */
  standalone?: A;
}

const ACTION_PATTERN = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/;

const RESERVED_CATEGORIES = ['audit_log', 'data'];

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

/** Defines an audit event once, with its schemas and privacy markers. */
export function defineEvent<
  const Action extends string,
  C extends AnySchema | undefined = undefined,
  M extends AnySchema | undefined = undefined,
  T extends string | undefined = undefined,
  U extends AffectedUserMode = 'none',
  S extends EventSource = 'internal',
  A extends boolean = false,
>(
  action: Action,
  options: EventOptions<C, M, T, U, S, A> = {},
): AuditEvent<{
  action: Action;
  changes: OutputOf<C>;
  metadata: OutputOf<M>;
  metadataInput: M extends AnySchema ? SchemaInput<M> : never;
  target: T;
  affectedUser: U;
  source: S;
  standalone: A;
}> {
  checkAction(action);

  const runtime = runtimeOptions(action, options);
  const event: AuditEvent = {
    action,
    options: runtime,
    log: async (input) => boundInstance(event).log(event, input),
    deny: async (input) => boundInstance(event).deny(event, input),
    stage: async (input) => boundInstance(event).stage(event, input),
  };

  return event as never;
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

  return {
    version,
    source: options.source ?? 'internal',
    target: options.target,
    affectedUser: options.affectedUser ?? 'none',
    changes: options.changes,
    metadata: options.metadata,
    privacy,
    tier: options.tier,
    standalone: options.standalone ?? false,
    targetIsPerson: options.targetIsPerson ?? false,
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
