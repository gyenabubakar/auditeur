import { AuditValidationError } from '~/errors.ts';
import type { ActorInput, TargetRef } from '~/events/inputs.ts';

/** The fields of a Polar webhook payload that are read here, as Polar sends them. */
export interface PolarEvent {
  type: string;
  /** When the event happened, in ISO 8601. */
  timestamp: string;
  /** The event id. Only in newer API versions, such as 2027-01. */
  event_id?: string;
  data: { id?: unknown };
}

export interface PolarEventOptions {
  /** The `webhook-id` header: the event id, the same on every retry. */
  id?: string;
}

export interface PolarEventMetadata {
  eventType: string;
}

export interface PolarLogInput {
  actor: ActorInput;
  target: TargetRef;
  occurredAt: string;
  idempotencyKey: string;
  metadata: PolarEventMetadata;
}

/**
 * The `audit.log.Event()` input for a verified Polar webhook event, for an event defined with
 * `source: 'external'` and a target. Polar is the actor, `data` is the target, and `occurredAt`
 * is Polar's `timestamp`. The idempotency key is the event id, so an event Polar sends twice is
 * written once. Nothing else from `data` is copied: it can hold personal data.
 */
export function fromPolarEvent(event: PolarEvent, options: PolarEventOptions = {}): PolarLogInput {
  const objectId = event.data?.id;

  if (typeof event.type !== 'string' || event.type === '') {
    throw new AuditValidationError('Polar event has no type');
  }

  if (typeof objectId !== 'string' || objectId === '') {
    throw new AuditValidationError(
      `Polar event ${event.type}: data has no id to use as the target`,
    );
  }

  const time = typeof event.timestamp === 'string' ? Date.parse(event.timestamp) : Number.NaN;

  if (Number.isNaN(time)) {
    throw new AuditValidationError(`Polar event ${event.type}: timestamp must be an ISO 8601 time`);
  }

  return {
    actor: { type: 'system', name: 'polar' },
    target: { id: objectId },
    occurredAt: new Date(time).toISOString(),
    idempotencyKey: idempotencyKeyOf(event, objectId, options),
    metadata: { eventType: event.type },
  };
}

/**
 * The event id when there is one. Without it, such as in the better-auth plugin's handlers, which
 * get no headers, the type, object and time, which stay the same on every retry.
 */
function idempotencyKeyOf(event: PolarEvent, objectId: string, options: PolarEventOptions): string {
  const id = options.id ?? event.event_id;

  if (typeof id === 'string' && id !== '') return `polar:${id}`;

  return `polar:${event.type}:${objectId}:${event.timestamp}`;
}
