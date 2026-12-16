import { describe, expect, it } from 'vitest';
import * as z from 'zod';
import { createInstance } from '~/auditeur.ts';
import { AuditValidationError } from '~/errors.ts';
import { defineEvent } from '~/events/index.ts';
import { memoryAdapter } from '~/memory/adapter.ts';
import { TEST_KEK } from '~/testing/index.ts';
import subscriptionUpdated from './fixtures/stripe-customer-subscription-updated.json' with { type: 'json' };
import invoicePaid from './fixtures/stripe-invoice-paid.json' with { type: 'json' };
import setupIntentCreated from './fixtures/stripe-setup-intent-created.json' with { type: 'json' };
import { fromStripeEvent } from './stripe.ts';

/*
 * Fixture sources (docs.stripe.com, read 2026-12-08):
 * - stripe-setup-intent-created.json: the "Event object" example of /api/events/object, as
 *   published.
 * - stripe-customer-subscription-updated.json and stripe-invoice-paid.json: `data.object` is
 *   the published example of /api/subscriptions/object and /api/invoices/object. Stripe
 *   publishes no full event for these types, so the envelope (id, created, account, request,
 *   previous_attributes) is written by us in the shape of the Event object example.
 */

const TENANT = 'tenant_acme';
const STRIPE_METADATA = z.object({
  eventType: z.string(),
  livemode: z.boolean(),
  account: z.string().optional(),
});
const InvoicePaid = defineEvent('billing.invoice_paid', {
  source: 'external',
  standalone: true,
  target: 'invoice',
  metadata: STRIPE_METADATA,
});
const SubscriptionUpdated = defineEvent('billing.subscription_updated', {
  source: 'external',
  standalone: true,
  target: 'subscription',
  metadata: STRIPE_METADATA,
});

describe('fromStripeEvent', () => {
  it('maps the Event object example from Stripe docs', () => {
    expect(fromStripeEvent(setupIntentCreated)).toEqual({
      actor: { type: 'system', name: 'stripe' },
      target: { id: 'seti_1NG8Du2eZvKYlo2C9XMqbR0x' },
      occurredAt: '2023-06-06T22:19:30.000Z',
      idempotencyKey: 'stripe:evt_1NG8Du2eZvKYlo2CUI79vXWy',
      metadata: { eventType: 'setup_intent.created', livemode: false },
    });
  });

  it('copies nothing from the object but its id', () => {
    const input = fromStripeEvent(invoicePaid);

    expect(input.metadata).toEqual({
      eventType: 'invoice.paid',
      livemode: false,
      account: 'acct_1032D82eZvKYlo2C',
    });
    expect(JSON.stringify(input)).not.toContain('jennyrosen@example.com');
    expect(JSON.stringify(fromStripeEvent(setupIntentCreated))).not.toContain('_secret_');
  });

  it('refuses an event without an object id or with a bad created time', () => {
    const noId = { ...setupIntentCreated, data: { object: { object: 'balance' } } };
    const badTime = { ...setupIntentCreated, created: 1686089970.5 };

    expect(() => fromStripeEvent(noId)).toThrow(AuditValidationError);
    expect(() => fromStripeEvent(badTime)).toThrow(/whole seconds/);
  });

  it('is accepted by log(), and an event Stripe sends twice is written once', async () => {
    const audit = createInstance(
      {
        database: memoryAdapter(),
        events: { InvoicePaid, SubscriptionUpdated },
        keys: { kek: TEST_KEK },
      },
      true,
    );

    const paid = await audit.log.InvoicePaid({ tenantId: TENANT, ...fromStripeEvent(invoicePaid) });
    const again = await audit.log.InvoicePaid({
      tenantId: TENANT,
      ...fromStripeEvent(invoicePaid),
    });
    const updated = await audit.log.SubscriptionUpdated({
      tenantId: TENANT,
      ...fromStripeEvent(subscriptionUpdated),
    });

    expect(paid).toMatchObject({
      source: 'external',
      actor: { type: 'system', name: 'stripe' },
      target: { type: 'invoice', id: 'in_1MtHbELkdIwHu7ixl4OzzPMv', name: null },
      occurredAt: '2023-04-04T21:41:40.000Z',
      idempotencyKey: 'stripe:evt_fixture_invoice_paid',
    });
    expect(again.id).toBe(paid.id);
    expect(updated).toMatchObject({
      target: { type: 'subscription', id: 'sub_1MowQVLkdIwHu7ixeRlqHVzs' },
      occurredAt: '2023-03-23T22:16:40.000Z',
      metadata: { eventType: 'customer.subscription.updated', livemode: false },
    });
  });
});
