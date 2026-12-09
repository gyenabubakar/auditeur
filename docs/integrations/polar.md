# Polar

`fromPolarEvent(event, { id })`, from `auditeur/integrations/polar`, turns a Polar webhook event
into `.log()` input. It needs nothing from `@polar-sh/sdk`: it reads only `type`, `timestamp`,
`event_id` and `data.id`, from the event as `validateEvent` returns it.

```ts
import { webhooks } from '@polar-sh/sdk/2026-10';
import { defineEvent } from 'auditeur';
import { fromPolarEvent } from 'auditeur/integrations/polar';
import * as z from 'zod';

export const OrderPaid = defineEvent('billing.order_paid', {
  source: 'external',
  standalone: true,
  target: 'order',
  metadata: z.object({ eventType: z.string() }),
});

// In your webhook route. validateEvent checks the signature and throws if it is wrong.
const headers = Object.fromEntries(request.headers);
const event = await webhooks.validateEvent(
  await request.text(),
  headers,
  process.env.POLAR_WEBHOOK_SECRET!,
);

if (event.type === 'order.paid') {
  await OrderPaid.log({ tenantId, ...fromPolarEvent(event, { id: headers['webhook-id'] }) });
}
```

Check the signature first. The helper trusts what it is given.

## With the better-auth plugin

If you receive webhooks through the `webhooks()` plugin of `@polar-sh/better-auth`, its handlers
get the event but not the request headers. Call the helper without `id`:

```ts
import { polar, webhooks } from '@polar-sh/better-auth';
import { fromPolarEvent } from 'auditeur/integrations/polar';

polar({
  client: polarClient,
  use: [
    webhooks({
      secret: process.env.POLAR_WEBHOOK_SECRET!,
      onOrderPaid: async (event) => {
        await OrderPaid.log({ tenantId, ...fromPolarEvent(event) });
      },
    }),
  ],
});
```

The `auditeur()` better-auth plugin does not log Polar's events itself: payments, refunds and
subscription changes reach your app as webhooks, so log them with this helper.

## What it returns

| Field            | Value                                                 |
| ---------------- | ----------------------------------------------------- |
| `actor`          | `{ type: 'system', name: 'polar' }`                   |
| `target`         | `{ id: event.data.id }`, such as the order            |
| `occurredAt`     | Polar's `timestamp` as RFC 3339 UTC with milliseconds |
| `idempotencyKey` | `polar:` and the event id (see below)                 |
| `metadata`       | `{ eventType }`                                       |

The event must be defined with `source: 'external'`: the entry records when Polar says it
happened (`occurredAt`), next to when it was written (`recordedAt`).

**Polar sends some events more than once**, and retries an event until your route answers. The
idempotency key makes a repeated event write once, and `log()` returns the first entry. The key
is unique per tenant. It is, in this order:

1. `polar:` and the `id` you pass, which should be the `webhook-id` header: Polar's event id,
   the same on every retry.
2. `polar:` and the body's `event_id`, which API version 2027-01 and later send.
3. Otherwise, `polar:`, the type, `data.id` and `timestamp`. Polar stores each event and sends
   the same body on every retry, so these stay the same, but Polar documents only the header as
   the event's id. Pass the header when your route can read it.

Keep to one of these for a webhook route. A route that passed the header for some deliveries and
nothing for others would give the same event two keys.

**Nothing else from `data` is copied.** Polar objects hold names, emails, billing addresses,
cancellation comments and license keys. If you need a field, such as the amount, add it to the
event's metadata schema and pass it yourself. Mark personal data with `pii()` or `sensitive()`.

```ts
const input = fromPolarEvent(event, { id: headers['webhook-id'] });

await OrderPaid.log({
  tenantId,
  ...input,
  metadata: { ...input.metadata, totalAmount: event.data.total_amount },
});
```

## Which events to log

Worth logging, because they change what someone pays or can use:

- `subscription.created`, `active`, `canceled`, `uncanceled`, `revoked`, `paused`, `resumed`,
  `updated` and `past_due`
- `order.paid` and `order.refunded`, `refund.created` and `refund.updated`, `dispute.created` and
  `dispute.updated`
- `benefit_grant.created` and `benefit_grant.revoked`, such as a license key or repository access
- `customer.created`, `customer.updated` and `customer.deleted`
- `customer_seat.assigned`, `claimed` and `revoked`

Usually noise: `checkout.*`, `subscription.cycled`, `subscription.migrated`, `order.created`,
`order.updated`, `customer.state_changed`, `benefit_grant.cycled` and `benefit_grant.updated`.

## Limits

- An event whose `data` has no `id` cannot have a target: the helper throws
  `AuditValidationError`. So does one with no `type` or a `timestamp` it cannot read.
- Polar has no live/test flag in its events: its sandbox is a separate environment with its own
  webhook secret. Log sandbox events to another tenant, or not at all.
- A webhook says what happened, not who did it in Polar's dashboard, so the actor is always
  Polar.
