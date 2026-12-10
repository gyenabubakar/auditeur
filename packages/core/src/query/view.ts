import type { Json, JsonObject } from '~/canonicalize.ts';
import type { Redacted } from '~/decode.ts';
import type { ApiKeySnapshot, AuditEntry, Changes } from '~/types.ts';

/** A value the reader may not see: masked for them, or erased. */
export type Hidden<T> = T | Redacted;

export interface UserView {
  id: string;
  email: Hidden<string | null>;
  name: Hidden<string | null>;
}

export type ActorView =
  | { type: 'user'; user: UserView }
  | { type: 'api_key'; key: ApiKeySnapshot; issuedBy: UserView }
  | { type: 'system'; name: string }
  | { type: 'agent'; name: string; onBehalfOf: UserView | null }
  | { type: 'impersonation'; operator: UserView; subject: UserView }
  | { type: 'anonymous' };

export interface TargetView {
  type: string;
  id: string;
  name: Hidden<string | null>;
}

export interface OriginView {
  ip: Hidden<string | null>;
  userAgent: Hidden<string | null>;
  country: string | null;
}

/** An event's changes, typed by its schema. */
export interface ChangesView<T> {
  fields: string[];
  before: Partial<T> | null;
  after: Partial<T> | null;
}

/** One piece of a description, so a UI can render an actor as a link and the rest as text. */
export type DescriptionPart =
  | { kind: 'text'; text: string }
  | { kind: 'actor'; actor: ActorView }
  | { kind: 'user'; user: UserView }
  | { kind: 'target'; target: TargetView }
  | { kind: 'value'; value: Json }
  | { kind: 'redacted'; reason: Redacted['$redacted'] };

export type Description = DescriptionPart[];

/**
 * An entry as a reader sees it: upcast to the event's current version, decrypted as far as
 * the reader may, with a description. Values the reader may not see are `Redacted`, never
 * `null`, so "hidden" and "erased" stay apart from "empty". In `changes` and `metadata`, the
 * fields marked `pii()` or `sensitive()` can be `Redacted` too.
 */
export interface AuditEntryView<C = Changes | null, M = JsonObject> extends Omit<
  AuditEntry,
  'actor' | 'target' | 'affectedUser' | 'origin' | 'changes' | 'metadata'
> {
  actor: ActorView;
  target: TargetView | null;
  affectedUser: UserView | null;
  origin: OriginView | null;
  changes: C;
  metadata: M;
  /** In the locale asked for (or its language), else English, else a plain sentence. */
  description: Description;
  /**
   * The event's short name, such as `Role changed`: in the locale asked for, else English, else
   * made from the action (`member.role_updated` reads `Member role updated`).
   */
  label: string;
}
