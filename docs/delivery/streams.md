# Log streams

A stream sends a tenant's entries somewhere else as they are sealed: a SIEM, a bucket, the
tenant's own webhook. Each tenant manages its own streams: inside a context of one tenant,
naming another tenant's `tenantId` is refused (see
[Who may read what](../reading/querying.md#who-may-read-what)).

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

A tenant admin who picks a stream's URL could point it inside your network, such as at
`http://127.0.0.1:6379` or the cloud metadata address `169.254.169.254`. Your server would then
send requests there, and "Send a test" would say whether they worked. So by default streams
refuse:

- `localhost`, `*.localhost`, `*.local`, `*.internal`, `*.home.arpa`, and names with no dot,
  such as `redis`;
- loopback, private, link-local, shared (`100.64.0.0/10`), multicast and reserved IPv4
  addresses, in any form the URL parser takes (`2130706433` and `0x7f.1` are `127.0.0.1`);
- the IPv6 versions of these: `::1`, `fc00::/7`, `fe80::/10`, and IPv4 inside IPv6
  (`::ffff:127.0.0.1`, NAT64, 6to4).

The check runs when a stream is created or changed (`streams.create()` and `streams.update()`
throw `AuditValidationError`), and again before each send, so a stream saved under other rules
is refused too: `streams.test()` answers `{ ok: false, error }` and the worker records the error
in `lastError`. Redirects are never followed, since one could point anywhere: a `3xx` answer is a
failed send. Datadog's `site` must be a Datadog domain (`datadoghq.com`, `datadoghq.eu`,
`ddog-gov.com`, or a subdomain of one).

The check only reads the URL. It does not resolve DNS, which core cannot do on every runtime, so
a public name that resolves to a private address (such as `localtest.me`) passes it. Close that
gap with `checkUrl`, which runs after the built-in check, on save and before each send:

```ts
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

const audit = auditeur({
  /* … */
  streams: {
    async checkUrl(url) {
      const host = url.hostname.replace(/^\[|\]$/g, '');
      const addresses = isIP(host)
        ? [host]
        : (await lookup(host, { all: true })).map((a) => a.address);

      return addresses.every((address) => !isPrivateAddress(address)); // your own check
    },
  },
});
```

A name can still resolve to a new address between the check and the send (DNS rebinding). For
full safety, also send stream traffic through an egress proxy that checks the address it
connects to, such as [Smokescreen](https://github.com/stripe/smokescreen), or from a network
that cannot reach internal services.

If your streams really must reach private hosts, such as a collector in the same VPC, and only
people you trust set the URLs, turn the built-in check off:

```ts
const audit = auditeur({ /* … */ streams: { allowPrivateHosts: true } });
```

Destinations of your own (below) are not checked: they are your code. A failed send keeps the
start of the response in `lastError`, which `streams.list()` shows.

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
