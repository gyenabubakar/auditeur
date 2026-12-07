import type { AnySchema } from '../schema.ts';
import type { AuditEntry, EventSource } from '../types.ts';
import type { AffectedUserMode, DenyInput, EventDef, LogInput, StageInput } from './inputs.ts';
import type { PrivacyMarker } from './markers.ts';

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
  standalone: boolean;
  targetIsPerson: boolean;
}

/** A validated entry, not yet written. Pass it to `audit.logLinked()` or `audit.logBatch()`. */
export interface StagedEntry {
  readonly event: EventHandle;
  readonly input: Readonly<Record<string, unknown>>;
}
