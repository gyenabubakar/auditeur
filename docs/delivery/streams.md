# Log streams

A stream sends a tenant's entries somewhere else as they are sealed: a SIEM, a bucket, the
tenant's own webhook. Each tenant manages its own streams.

```ts
import { webhook } from 'auditeur/destinations';

const stream = await audit.streams.create({
  tenantId: 'acme',
  destination: webhook({ url: 'https://siem.acme.com/in', secret: process.env.WEBHOOK_SECRET! }),
  filter: 'action:auth.* outcome:denied',
});
```

Built-in destinations, from `auditeur/destinations`:

| Destination | Sends                                                                 |
| ----------- | --------------------------------------------------------------------- |
| `webhook`   | each batch as one JSON POST, signed with `X-Auditeur-Signature`       |
| `s3`        | each batch as one NDJSON object; `lockDays` locks it with Object Lock |
| `datadog`   | one Datadog log per entry, through the Logs intake API                |
| `splunk`    | one HTTP Event Collector event per entry                              |
| `otlp`      | one OpenTelemetry log record per entry, over OTLP/HTTP JSON           |

## Only sealed entries, at least once

A stream reads the sealed log, from a cursor that moves only after the destination accepts a
batch. So:

- an entry whose transaction rolled back is never sent: it was never sealed;
- an entry is sent in order, after its seal, with its sequence;
- a send that fails, or a worker killed after sending but before moving the cursor, sends the
  same entries again.

Delivery is **at least once**: a receiver will sometimes get an entry twice. Drop the ones you
already have by `entry.id`. Exactly once is not possible across two systems without the
receiver's help.

## Options

- `filter`: which entries go, in the [filter language](../reading/querying.md). Defaults to all.
- `pii`: `mask` (the default) sends personal data masked; `decrypt` sends it in clear.
  `sensitive()` values always stay masked.
- `from`: `now` (the default) sends entries sealed from now on; `start` sends the whole log.

The destination's settings hold credentials, so they are stored encrypted with a tenant key,
and `audit.streams.list()` never shows them. Creating, changing, pausing and deleting a stream
are each logged (`audit_log.stream_created` and so on), without the settings.

## Failures

A failed send is retried later, waiting longer each time: 1 s, then doubling up to 15 minutes,
with some randomness. After 5 failures in a row the stream is `failing`, and an
`audit_log.stream_failing` entry says so. It keeps retrying: once the destination is back, it
catches up from where it stopped and is `active` again. One failing stream never holds up
sealing or other streams: a send that gets no answer in 30 s counts as failed.

```ts
await audit.streams.pause({ tenantId, streamId });
await audit.streams.resume({ tenantId, streamId }); // retries now, without waiting
await audit.streams.replay({ tenantId, streamId, fromSequence: 1200 }); // sends again
```

`audit.health()` lists streams that are behind, paused or failing.

## Testing the settings

```ts
await audit.streams.test({ tenantId, streamId }); // { ok: true } or { ok: false, error }
```

It sends the destination one made-up entry, not from the log: action `audit_log.stream_tested`,
sequence 0, with `metadata: { test: true }`. So a person can check a URL or a token without
waiting for real entries. A failed send is the answer, not an error. Each test is logged as
`audit_log.stream_tested`, with whether it worked.

## Checking a webhook

The receiver checks the signature against the raw body, before parsing it:

```ts
import { verifyWebhookSignature } from 'auditeur/destinations';

const ok = await verifyWebhookSignature({
  secret: process.env.WEBHOOK_SECRET!,
  header: request.headers.get('x-auditeur-signature') ?? '',
  body: await request.text(),
});
```

It refuses a signature older than 5 minutes (`toleranceSeconds`), so a captured request cannot
be replayed later.

## When tenants set the destination

Destination URLs must be `http` or `https`, with no user or password in them. Auditeur does not
check where a URL points. If your customers can create streams, check the host before you pass
it on: refuse private and internal addresses (such as `10.0.0.0/8` or `169.254.169.254`), or
your server will send requests inside your own network. A failed send keeps the start of the
response in `lastError`, which `streams.list()` shows.

## Destinations of your own

A stream stores its destination as `{ type, config }` and builds it again on each run. To add
a type, give the instance a builder for it:

```ts
import { auditeur } from 'auditeur';

const audit = auditeur({
  /* … */
  destinations: { kafka: (config) => kafkaDestination(config) },
});
```
