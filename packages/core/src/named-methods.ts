import { AuditConfigError } from './errors.ts';
import type { AuditInstance, AuditWriter } from './auditeur-types.ts';
import type { AuditEvent, EventHandle, EventMap } from './events/index.ts';
import type { EventWriter } from './pipeline/writer.ts';

/** One method per event, under the name it has in `events`. */
export function byName<M>(events: EventMap, method: (event: AuditEvent) => M): Record<string, M> {
  const methods: Record<string, M> = {};

  for (const [name, event] of Object.entries(events)) methods[name] = method(event as AuditEvent);

  return Object.freeze(methods);
}

/** `audit.log.Event(input)` and the rest, over the writer that takes the event as an argument. */
export function namedWriter<Tx>(writer: EventWriter<Tx>, events: EventMap): AuditWriter<Tx> {
  return {
    has: (event: EventHandle) => writer.has(event),
    log: byName(events, (event) => (input) => writer.log(event, input as never)),
    deny: byName(events, (event) => (input) => writer.deny(event, input as never)),
    stage: byName(events, (event) => (input) => writer.stage(event, input as never)),
    logLinked: (input) => writer.logLinked(input),
    logBatch: (input) => writer.logBatch(input),
  };
}

const writers = new WeakMap<AuditInstance, EventWriter<unknown>>();

/** Marks `instance` as written through `writer`, for `writerOf()`. */
export function keepWriter(instance: AuditInstance, writer: EventWriter<unknown>): void {
  writers.set(instance, writer);
}

/** The writer behind an instance, for the integrations, which log their own events. */
export function writerOf(audit: AuditInstance): EventWriter<unknown> {
  const writer = writers.get(audit);

  if (writer === undefined) {
    throw new AuditConfigError('Pass an Auditeur instance: one from auditeur() or audit.bind()');
  }

  return writer;
}
