import type { DatabaseAdapter } from '~/adapter.ts';
import type { ApiKeySnapshot, EventSource } from '~/types.ts';

/**
 * Augment this to type `tx` in `Event.log()` with your adapter's transaction:
 *
 * ```ts
 * declare module 'auditeur' {
 *   interface Register {
 *     database: typeof database;
 *   }
 * }
 * ```
 */
// oxlint-disable-next-line typescript/no-empty-interface, typescript/no-empty-object-type
export interface Register {}

export type RegisteredTx = Register extends { database: DatabaseAdapter<infer Tx> } ? Tx : unknown;

export type AffectedUserMode = 'required' | 'optional' | 'none';

/** A user by id (resolved with `resolveUser`) or with the snapshot fields filled in. */
export interface UserRef {
  id: string;
  email?: string | null;
  name?: string | null;
}

export interface ApiKeyRef {
  id: string;
  name?: string | null;
  prefix?: string | null;
}

export interface TargetRef {
  id: string;
  name?: string | null;
}

export type ActorInput =
  | { type: 'user'; id: string }
  | { type: 'user'; user: UserRef }
  | { type: 'api_key'; key: ApiKeyRef | ApiKeySnapshot; issuedBy: UserRef }
  | { type: 'system'; name: string }
  | {
      type: 'agent';
      name: string;
      id?: string | null;
      verified?: boolean;
      onBehalfOf?: UserRef | null;
    }
  | { type: 'impersonation'; operator: UserRef; subject: UserRef }
  | { type: 'anonymous' };

/** What a coalescing key is made from: the entry as it was given, before anything is resolved. */
export interface CoalesceInput {
  actor: ActorInput;
  affectedUser: UserRef | null;
  target: TargetRef | null;
  origin: OriginInput | null;
  requestId: string | null;
  metadata: Record<string, unknown>;
}

export interface CoalesceOptions {
  /** The values that make two entries "the same", such as `(e) => [e.origin?.ip]`. JSON only. */
  key: (entry: CoalesceInput) => readonly unknown[];
  /** How many entries per key and window are written in full. */
  after: number;
  /** `30s`, `10m`, `1h`. Windows are fixed slots of this length. */
  window: string;
}

export interface OriginInput {
  ip?: string | null;
  userAgent?: string | null;
  country?: string | null;
}

/** The AI agent a request or run is for. */
export interface AgentContext {
  /** Stable: the connection, OAuth client or API key id. */
  id: string;
  /** What people read, such as `Claude`. */
  name: string;
  /** The name is proven (for example by a metadata host), not only claimed by the client. */
  verified: boolean;
  /** The person the agent acts for. */
  onBehalfOf: UserRef | null;
  model?: string;
  /** The conversation or run id. */
  session?: string;
  clientId?: string;
}

/** What `audit.context.run()` carries. Each field can also be passed to a single call. */
export interface AuditContext {
  tenantId?: string;
  actor?: ActorInput;
  requestId?: string | null;
  origin?: OriginInput | null;
  /**
   * While set, an entry whose actor is the user the agent acts for (`agent.onBehalfOf`) is
   * stored as the agent acting for that user. Other users are left as they are.
   */
  agent?: AgentContext;
}

export interface ChangesInput<T> {
  before: Partial<T> | null;
  after: Partial<T> | null;
  /** Checked against `before` and `after` when given; computed when left out. */
  fields?: string[];
}

/** An event's types, as `defineEvent()` infers them. */
export interface EventDef {
  action: string;
  changes: unknown;
  metadata: unknown;
  metadataInput: unknown;
  target: string | undefined;
  affectedUser: AffectedUserMode;
  source: EventSource;
  standalone: boolean;
  /** The event's privacy map, which decides how a read shows each field. */
  privacy?: unknown;
  /** What `describe` gets: the read view without the `secret()` fields. */
  describeInput?: unknown;
}

type TargetField<D extends EventDef> = D['target'] extends string
  ? { target: TargetRef }
  : { target?: never };

type AffectedUserField<D extends EventDef> = D['affectedUser'] extends 'required'
  ? { affectedUser: UserRef }
  : D['affectedUser'] extends 'optional'
    ? { affectedUser?: UserRef | null }
    : { affectedUser?: never };

type MetadataField<D extends EventDef> = [D['metadata']] extends [never]
  ? { metadata?: never }
  : object extends D['metadataInput']
    ? { metadata?: D['metadataInput'] }
    : { metadata: D['metadataInput'] };

type OccurredAtField<D extends EventDef> = D['source'] extends 'external'
  ? { occurredAt: string | Date }
  : { occurredAt?: never };

interface CommonFields extends AuditContext {
  idempotencyKey?: string;
}

type ChangesField<D extends EventDef, Required extends boolean> = [D['changes']] extends [never]
  ? { changes?: never }
  : Required extends true
    ? { changes: ChangesInput<D['changes']> }
    : { changes?: ChangesInput<D['changes']> };

type EntryFields<D extends EventDef, ChangesRequired extends boolean> = TargetField<D> &
  AffectedUserField<D> &
  MetadataField<D> &
  OccurredAtField<D> &
  ChangesField<D, ChangesRequired> &
  CommonFields;

/** `tx` is required unless the event is standalone or the adapter has no transactions. */
export type TxField<Tx, Standalone extends boolean> = Standalone extends true
  ? { tx?: Tx | null }
  : [Tx] extends [null]
    ? { tx?: null }
    : { tx: Tx };

export type LogInput<D extends EventDef, Tx = RegisteredTx> = EntryFields<D, true> &
  TxField<Tx, D['standalone']>;

export type StageInput<D extends EventDef> = EntryFields<D, true>;

/** A denial needs no `tx`: it always commits on its own. */
export type DenyInput<D extends EventDef> = EntryFields<D, false> & { reason: string };
