# Running the workers

Streams and alerts are sent by a worker you run, which also writes the summary entries of
[coalesced](alerts.md#coalescing) events: `audit.deliver()` does one pass. Nothing is
sent while no worker runs; entries wait in the log, so a worker that starts late catches up.

In a long-running Node process, loop it:

```ts
const worker = audit.startDelivery({ intervalMs: 2000 });
// on shutdown
await worker.stop();
```

## Serverless

On serverless platforms there is no long-running process: call `deliver()` from a scheduled
job. Seal first, unless something else runs the sealer, because only sealed entries are sent.

**Vercel Cron.** Add the job to `vercel.json`, and protect the route with `CRON_SECRET`, which
Vercel sends as a bearer token. Check how often your plan lets a cron job run.

```json
{ "crons": [{ "path": "/api/audit-worker", "schedule": "* * * * *" }] }
```

```ts
export async function GET(request: Request) {
  if (request.headers.get('authorization') !== `Bearer ${process.env.CRON_SECRET}`) {
    return new Response('Unauthorized', { status: 401 });
  }

  await audit.seal();
  const run = await audit.deliver();

  return Response.json(run);
}
```

**Cloudflare Cron Triggers.** Add `[triggers] crons = ["* * * * *"]` to your Wrangler config,
and keep the run alive with `waitUntil`:

```ts
export default {
  async scheduled(_controller, env, ctx) {
    ctx.waitUntil(audit.seal().then(() => audit.deliver()));
  },
} satisfies ExportedHandler;
```

A run sends at most one batch per stream (500 entries by default, `limit` to change). When
`run.more` is `true`, some stream had more to send: call `deliver()` again in the same job if
your time limit allows.

## Several workers

Running the worker in every app instance is safe for streams: a run claims the streams it
sends, and other runs skip them. A worker that dies mid-send leaves its streams to the others
after 5 minutes, and they send that batch again. Alert rules are not claimed: two runs at the
same moment can send the same alert twice. If that matters, run the worker in one place only.

## Watching it

`audit.health()` lists streams that are behind, paused or failing, the furthest behind first,
and warns when a stream is failing. A stream that stays behind means the worker does not run
often enough, or a run takes longer than its time limit.
