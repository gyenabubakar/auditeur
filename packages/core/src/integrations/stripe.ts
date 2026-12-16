import { AuditValidationError } from '~/errors.ts';
import type { ActorInput, TargetRef } from '~/events/inputs.ts';

/** The fields of a Stripe event (a snapshot event, `object: "event"`) that are read here. */
export interface StripeEvent {
  id: string;
  type: string;
  /** Seconds since the Unix epoch. */
  created: number;
  livemode: boolean;
  /** The connected account the event came from, for Connect. */
  account?: string | null;
  /** Any Stripe object: its `id`, when it has one, is the target. (Stripe's types have no index signature.) */
  data: { object: object };
}

export interface StripeEventMetadata {
  eventType: string;
  livemode: boolean;
  account?: string;
}

export interface StripeLogInput {
  actor: ActorInput;
  target: TargetRef;
  occurredAt: string;
  idempotencyKey: string;
  metadata: StripeEventMetadata;
}

/**
 * The `audit.log.Event()` input for a verified Stripe webhook event, for an event defined with
 * `source: 'external'` and a target. Stripe is the actor, the event's object is the target,
 * and `occurredAt` is Stripe's `created` time. The idempotency key is the event id, so an
 * event Stripe sends twice is written once. Nothing else from the object is copied: it can
 * hold personal data and secrets.
 */
export function fromStripeEvent(event: StripeEvent): StripeLogInput {
  const object = event.data.object;
  const objectId = 'id' in object ? object.id : undefined;

  if (typeof event.id !== 'string' || event.id === '') {
    throw new AuditValidationError('Stripe event has no id');
  }

  if (typeof objectId !== 'string' || objectId === '') {
    throw new AuditValidationError(
      `Stripe event ${event.id}: data.object has no id to use as the target`,
    );
  }

  if (!Number.isSafeInteger(event.created)) {
    throw new AuditValidationError(`Stripe event ${event.id}: created must be whole seconds`);
  }

  const metadata: StripeEventMetadata = { eventType: event.type, livemode: event.livemode };

  if (typeof event.account === 'string') metadata.account = event.account;

  return {
    actor: { type: 'system', name: 'stripe' },
    target: { id: objectId },
    occurredAt: new Date(event.created * 1000).toISOString(),
    idempotencyKey: `stripe:${event.id}`,
    metadata,
  };
}
