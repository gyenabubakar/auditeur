import type { JsonObject } from './canonicalize.ts';

export interface UserSnapshot {
  id: string;
  email: string | null;
  name: string | null;
}

export interface ApiKeySnapshot {
  id: string;
  name: string | null;
  prefix: string | null;
}

export interface TargetSnapshot {
  type: string;
  id: string;
  name: string | null;
}

/** An AI agent as the actor. `verified`: its name is proven, not only claimed. */
export interface AgentSnapshot {
  type: 'agent';
  id: string | null;
  name: string;
  verified: boolean;
  onBehalfOf: UserSnapshot | null;
}

export type Actor =
  | { type: 'user'; user: UserSnapshot }
  | { type: 'api_key'; key: ApiKeySnapshot; issuedBy: UserSnapshot }
  | { type: 'system'; name: string }
  | AgentSnapshot
  | { type: 'impersonation'; operator: UserSnapshot; subject: UserSnapshot }
  | { type: 'anonymous' };

export type ActorType = Actor['type'];

export interface Changes {
  /** The top-level fields that changed, sorted. */
  fields: string[];
  /** `null`: the target did not exist. */
  before: JsonObject | null;
  /** `null`: the target no longer exists. */
  after: JsonObject | null;
}

export interface Origin {
  ip: string | null;
  userAgent: string | null;
  country: string | null;
}

export interface Seal {
  sequence: number;
  prevHash: string | null;
  hash: string;
  sealedAt: string;
}

export type Outcome = 'allowed' | 'denied';

/** What a hidden value reads as: not shown to this reader, or its key was destroyed. */
export interface Redacted {
  $redacted: 'pii' | 'sensitive' | 'erased';
}

/** A value the reader may not see: masked for them, or erased. */
export type Hidden<T> = T | Redacted;

/** A person in a written entry. The email and name are encrypted, so they can be `Redacted`. */
export interface UserView {
  id: string;
  email: Hidden<string | null>;
  name: Hidden<string | null>;
}

export type ActorView =
  | { type: 'user'; user: UserView }
  | { type: 'api_key'; key: ApiKeySnapshot; issuedBy: UserView }
  | { type: 'system'; name: string }
  | (Omit<AgentSnapshot, 'onBehalfOf'> & { onBehalfOf: UserView | null })
  | { type: 'impersonation'; operator: UserView; subject: UserView }
  | { type: 'anonymous' };

export interface TargetView {
  type: string;
  id: string;
  /** Encrypted when the event's target is a person. */
  name: Hidden<string | null>;
}

export interface OriginView {
  ip: Hidden<string | null>;
  userAgent: Hidden<string | null>;
  country: string | null;
}

export type EventSource = 'internal' | 'external';

/**
 * An audit entry as readers see it, after decryption. See spec/entry-v1.md, section 2.
 *
 * A value whose key was destroyed reads as `{ $redacted: 'erased' }`: a person's email and name,
 * the origin's IP and user agent, a person target's name, and the `pii()` and `sensitive()`
 * fields in `changes` and `metadata`.
 */
export interface AuditEntry {
  id: string;
  tenantId: string;
  action: string;
  eventVersion: number;
  source: EventSource;
  actor: ActorView;
  target: TargetView | null;
  affectedUser: UserView | null;
  outcome: Outcome;
  denialReason: string | null;
  changes: Changes | null;
  metadata: JsonObject;
  origin: OriginView | null;
  requestId: string | null;
  /** The agent tool call during which the entry was written, if there was one. */
  callId: string | null;
  causedBy: string | null;
  batchId: string | null;
  idempotencyKey: string | null;
  /**
   * The retention tier when it was written: the event's, else `retention.default`. `null` when
   * the instance had no retention option; such entries are in the default tier.
   */
  tier: string | null;
  occurredAt: string;
  recordedAt: string;
  seal: Seal | null;
}
