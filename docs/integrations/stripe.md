# Stripe

`fromStripeEvent(event)`, from `auditeur/integrations/stripe`, turns a Stripe webhook event into
`.log()` input. It needs nothing from the `stripe` package: it reads only `id`, `type`,
`created`, `livemode`, `account` and `data.object.id`.

```ts
import { defineEvent } from 'auditeur';
import { fromStripeEvent } from 'auditeur/integrations/stripe';
import * as z from 'zod';

const stripeMetadata = z.object({
  eventType: z.string(),
  livemode: z.boolean(),
  account: z.string().optional(),
});

export const InvoicePaid = defineEvent('billing.invoice_paid', {
  source: 'external',
  standalone: true,
  target: 'invoice',
  metadata: stripeMetadata,
});

// In your webhook route, after Stripe's signature check:
const event = stripe.webhooks.constructEvent(body, signature, endpointSecret);

if (event.type === 'invoice.paid') {
  await InvoicePaid.log({ tenantId, ...fromStripeEvent(event) });
}
```

Check the signature first. The helper trusts what it is given.

## What it returns

| Field            | Value                                                          |
| ---------------- | -------------------------------------------------------------- |
| `actor`          | `{ type: 'system', name: 'stripe' }`                           |
| `target`         | `{ id: event.data.object.id }`, such as the invoice            |
| `occurredAt`     | Stripe's `created` (seconds) as RFC 3339 UTC with milliseconds |
| `idempotencyKey` | `stripe:` and the event id                                     |
| `metadata`       | `{ eventType, livemode }`, and `account` for Connect events    |

The event must be defined with `source: 'external'`: the entry records when Stripe says it
happened (`occurredAt`), next to when it was written (`recordedAt`). The `source` is part of
the event, not of the input, so the helper does not return it.

**Stripe sends some events more than once.** The idempotency key is the event id, so a
repeated event is written once, and `log()` returns the first entry. The key is unique per
tenant.

**Nothing else from the object is copied.** Stripe objects hold names, emails, addresses and
client secrets. If you need a field, such as the amount, add it to the event's metadata schema
and pass it yourself. Mark personal data with `pii()` or `sensitive()`.

```ts
const input = fromStripeEvent(event);

await InvoicePaid.log({
  tenantId,
  ...input,
  metadata: { ...input.metadata, amountPaid: event.data.object.amount_paid },
});
```

## Limits

- It is for snapshot events (`"object": "event"`, with `data.object`). Thin events, which carry
  only a reference to the object, are not covered.
- An object without an `id` cannot be a target: the helper throws `AuditValidationError`.
- Stripe's `request.id` is a Stripe API request, not one of your requests, so it is not used as
  `requestId`.
