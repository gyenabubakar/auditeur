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

export type Actor =
  | { type: 'user'; user: UserSnapshot }
  | { type: 'api_key'; key: ApiKeySnapshot; issuedBy: UserSnapshot }
  | { type: 'system'; name: string }
  | { type: 'agent'; name: string; onBehalfOf: UserSnapshot | null }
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

export type EventSource = 'internal' | 'external';

/** An audit entry as readers see it, after decryption. See spec/entry-v1.md, section 2. */
export interface AuditEntry {
  id: string;
  tenantId: string;
  action: string;
  eventVersion: number;
  source: EventSource;
  actor: Actor;
  target: TargetSnapshot | null;
  affectedUser: UserSnapshot | null;
  outcome: Outcome;
  denialReason: string | null;
  changes: Changes | null;
  metadata: JsonObject;
  origin: Origin | null;
  requestId: string | null;
  causedBy: string | null;
  batchId: string | null;
  idempotencyKey: string | null;
  /** The event's retention tier when it was written, or `null` for the default tier. */
  tier: string | null;
  occurredAt: string;
  recordedAt: string;
  seal: Seal | null;
}
