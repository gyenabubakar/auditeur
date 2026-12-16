import { describe, expect, it } from 'vitest';
import * as z from 'zod';
import { createInstance } from '~/auditeur.ts';
import { AuditValidationError } from '~/errors.ts';
import { defineEvent } from '~/events/index.ts';
import { memoryAdapter } from '~/memory/adapter.ts';
import { TEST_KEK } from '~/testing/index.ts';
import { fromPolarEvent } from './polar.ts';

/*
 * Payloads in the shape of the webhook payload types of @polar-sh/sdk 1.6.0 (`type`,
 * `timestamp`, `api_version`, `data`, and `event_id` from API version 2027-01), cut down to a
 * few fields, with personal data that must not be copied.
 */
const ORDER_PAID = {
  type: 'order.paid',
  timestamp: '2026-12-01T10:15:30.123456Z',
  api_version: '2026-10',
  data: {
    id: 'b3c1f0a4-7d2e-4c55-9e0a-2f6c1a9d8e01',
    status: 'paid',
    total_amount: 2900,
    billing_name: 'Ada Lovelace',
    billing_address: { line1: '12 Analytical Row', city: 'London', country: 'GB' },
    customer: { id: 'c0ffee00-0000-4000-8000-000000000001', email: 'ada@example.com' },
  },
};

const SUBSCRIPTION_CANCELED = {
  event_id: 'evt_4f1d2c3b',
  type: 'subscription.canceled',
  timestamp: '2026-12-02T08:00:00Z',
  api_version: '2027-01',
  data: {
    id: '7e9a1b2c-3d4e-4f50-8a6b-7c8d9e0f1a2b',
    status: 'active',
    customer_cancellation_reason: 'too_expensive',
    customer_cancellation_comment: 'I lost my job, sorry',
    customer: { id: 'c0ffee00-0000-4000-8000-000000000001', email: 'ada@example.com' },
  },
};

const WEBHOOK_ID = 'msg_2LBY4dYXx8mFQ7dWwoWkjrvwz3a';
const TENANT = 'tenant_acme';
const POLAR_METADATA = z.object({ eventType: z.string() });
const OrderPaid = defineEvent('billing.order_paid', {
  source: 'external',
  standalone: true,
  target: 'order',
  metadata: POLAR_METADATA,
});
const SubscriptionCanceled = defineEvent('billing.subscription_canceled', {
  source: 'external',
  standalone: true,
  target: 'subscription',
  metadata: POLAR_METADATA,
});

describe('fromPolarEvent', () => {
  it('maps a webhook, with the webhook-id header as the key', () => {
    expect(fromPolarEvent(ORDER_PAID, { id: WEBHOOK_ID })).toEqual({
      actor: { type: 'system', name: 'polar' },
      target: { id: 'b3c1f0a4-7d2e-4c55-9e0a-2f6c1a9d8e01' },
      occurredAt: '2026-12-01T10:15:30.123Z',
      idempotencyKey: `polar:${WEBHOOK_ID}`,
      metadata: { eventType: 'order.paid' },
    });
  });

  it('uses event_id from the body when there is no header, and the header when both are given', () => {
    expect(fromPolarEvent(SUBSCRIPTION_CANCELED).idempotencyKey).toBe('polar:evt_4f1d2c3b');
    expect(fromPolarEvent(SUBSCRIPTION_CANCELED, { id: WEBHOOK_ID }).idempotencyKey).toBe(
      `polar:${WEBHOOK_ID}`,
    );
  });

  it('without an id, keys the event by type, object and time, the same on every retry', () => {
    const key = fromPolarEvent(ORDER_PAID).idempotencyKey;
    const later = { ...ORDER_PAID, timestamp: '2026-12-01T10:16:00Z' };

    expect(key).toBe(
      'polar:order.paid:b3c1f0a4-7d2e-4c55-9e0a-2f6c1a9d8e01:2026-12-01T10:15:30.123456Z',
    );
    expect(fromPolarEvent(structuredClone(ORDER_PAID)).idempotencyKey).toBe(key);
    expect(fromPolarEvent(later).idempotencyKey).not.toBe(key);
    expect(fromPolarEvent({ ...ORDER_PAID, type: 'order.refunded' }).idempotencyKey).not.toBe(key);
  });

  it('copies nothing from data but its id', () => {
    const text = JSON.stringify([
      fromPolarEvent(ORDER_PAID, { id: WEBHOOK_ID }),
      fromPolarEvent(SUBSCRIPTION_CANCELED),
    ]);

    for (const secret of ['ada@example.com', 'Ada Lovelace', 'Analytical', 'lost my job', '2900']) {
      expect(text).not.toContain(secret);
    }
  });

  it('refuses an event without a type, an object id, or a time it can read', () => {
    expect(() => fromPolarEvent({ ...ORDER_PAID, type: '' })).toThrow(AuditValidationError);
    expect(() => fromPolarEvent({ ...ORDER_PAID, data: {} })).toThrow(/data has no id/);
    expect(() => fromPolarEvent({ ...ORDER_PAID, data: { id: 42 } })).toThrow(/data has no id/);
    expect(() => fromPolarEvent({ ...ORDER_PAID, timestamp: 'yesterday' })).toThrow(/ISO 8601/);
  });

  it('is accepted by log(), and an event Polar sends twice is written once', async () => {
    const audit = createInstance(
      {
        database: memoryAdapter(),
        events: { OrderPaid, SubscriptionCanceled },
        keys: { kek: TEST_KEK },
      },
      true,
    );

    const paid = await audit.log.OrderPaid({
      tenantId: TENANT,
      ...fromPolarEvent(ORDER_PAID, { id: WEBHOOK_ID }),
    });
    const again = await audit.log.OrderPaid({
      tenantId: TENANT,
      ...fromPolarEvent(ORDER_PAID, { id: WEBHOOK_ID }),
    });
    const canceled = await audit.log.SubscriptionCanceled({
      tenantId: TENANT,
      ...fromPolarEvent(SUBSCRIPTION_CANCELED),
    });
    const canceledAgain = await audit.log.SubscriptionCanceled({
      tenantId: TENANT,
      ...fromPolarEvent(SUBSCRIPTION_CANCELED),
    });

    expect(paid).toMatchObject({
      source: 'external',
      actor: { type: 'system', name: 'polar' },
      target: { type: 'order', id: 'b3c1f0a4-7d2e-4c55-9e0a-2f6c1a9d8e01', name: null },
      occurredAt: '2026-12-01T10:15:30.123Z',
      metadata: { eventType: 'order.paid' },
    });
    expect(again.id).toBe(paid.id);
    expect(canceledAgain.id).toBe(canceled.id);
    expect(canceled.target).toMatchObject({ type: 'subscription' });
  });
});
