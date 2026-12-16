import type { KeyStore, NewEntry } from '~/adapter.ts';
import type { JsonObject } from '~/canonicalize.ts';
import type { ContextStore } from '~/context.ts';
import type { ActorInput, EventHandle, OriginInput, TargetRef, UserRef } from '~/events/index.ts';
import type { AuditEntry, Changes, Outcome } from '~/types.ts';

export interface ResolvedUser {
  email?: string | null;
  name?: string | null;
}

export interface ResolvedTarget {
  name?: string | null;
}

export interface Resolvers {
  /** Fills a user's email and name from their id. */
  resolveUser?: (id: string) => ResolvedUser | null | Promise<ResolvedUser | null>;
  /** Fills a target's name from its id, by target type. */
  resolveTarget?: Readonly<
    Record<string, (id: string) => ResolvedTarget | null | Promise<ResolvedTarget | null>>
  >;
  /** A two-letter country code for an IP. auditeur bundles no GeoIP data. */
  resolveCountry?: (ip: string) => string | null | Promise<string | null>;
}

type WriteMode = 'log' | 'deny' | 'stage';

export interface PrepareRequest {
  event: EventHandle;
  input: unknown;
  mode: WriteMode;
  store: ContextStore;
  defaultTenant: string | undefined;
}

/** An entry that passed validation. Nothing is resolved, masked or encrypted yet. */
export interface Prepared {
  event: EventHandle;
  store: ContextStore;
  tenantId: string;
  actor: ActorInput;
  target: TargetRef | null;
  affectedUser: UserRef | null;
  outcome: Outcome;
  denialReason: string | null;
  changes: Changes | null;
  metadata: JsonObject;
  origin: OriginInput | null;
  requestId: string | null;
  callId: string | null;
  idempotencyKey: string | null;
  occurredAt: string | null;
}

export interface BuildRequest {
  prepared: Prepared;
  keyStore: KeyStore<unknown>;
  tx: unknown;
  resolvers: Resolvers;
  /** `retention.default`: stored as the tier of events that name none. */
  defaultTier: string | null;
  causedBy: string | null;
  batchId: string | null;
}

export interface Built {
  row: NewEntry;
  /** The entry as the caller sees it: secrets masked, nothing encrypted, no `recordedAt`. */
  entry: Omit<AuditEntry, 'recordedAt'>;
}
