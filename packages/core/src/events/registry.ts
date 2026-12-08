import { AuditConfigError } from '~/errors.ts';
import type { AuditEntry } from '~/types.ts';
import type { EventHandle, StagedEntry } from './types.ts';

/** What an instance does for `Event.log()`, `Event.deny()` and `Event.stage()`. */
export interface EventRunner {
  log(event: EventHandle, input: unknown): Promise<AuditEntry>;
  deny(event: EventHandle, input: unknown): Promise<AuditEntry>;
  stage(event: EventHandle, input: unknown): Promise<StagedEntry>;
  /** A query for this event's entries only. */
  query(event: EventHandle, input: unknown): Promise<unknown>;
}

interface Binding {
  runner: EventRunner | null;
  /** Test instances take over events, so each test can use a fresh instance. */
  replaceable: boolean;
}

const bindings = new WeakMap<EventHandle, Binding>();

/**
 * Binds an event to the instance that registered it. A second, different instance makes
 * `Event.log()` throw, since it cannot know which one to use.
 */
export function bindEvent(event: EventHandle, runner: EventRunner, replaceable: boolean): void {
  const current = bindings.get(event);

  if (current === undefined || current.runner === runner || current.replaceable || replaceable) {
    bindings.set(event, { runner, replaceable });

    return;
  }

  bindings.set(event, { runner: null, replaceable: false });
}

export function boundInstance(event: EventHandle): EventRunner {
  const binding = bindings.get(event);

  if (binding === undefined) {
    throw new AuditConfigError(
      `${event.action} is not registered. Pass it in auditeur({ events }) before logging it.`,
    );
  }

  if (binding.runner === null) {
    throw new AuditConfigError(
      `${event.action} is registered in more than one instance, so Event.log() cannot tell ` +
        'which one to use. Call audit.log(event, input) on the instance instead.',
    );
  }

  return binding.runner;
}
