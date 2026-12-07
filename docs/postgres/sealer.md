# Running the sealer

The sealer gives each committed entry the next `sequence` of its tenant and links it into the
tenant's hash chain. Until then, an entry is stored but not yet tamper-evident.

Sealing runs after commit, so a business transaction never waits for a per-tenant lock.

## Three ways to run it

**A background loop**, for a long-running server:

```ts
const sealer = audit.startSealer({ intervalMs: 1000 });
// on shutdown:
await sealer.stop();
```

**A cron job**, for serverless apps (Vercel Cron, Cloudflare Workers Cron Triggers, …):

```ts
export async function GET() {
  const run = await audit.seal({ limit: 1000 });

  return Response.json(run); // { sealed, tenants, more }
}
```

`more: true` means the run's limit left entries behind: run it again sooner.

**The CLI**, as a process of its own:

```bash
npx auditeur seal --watch --url "$DATABASE_URL"
```

The CLI needs no keys: sealing hashes the stored bytes and never decrypts.

Running several sealers is safe. Each tenant is sealed by one sealer at a time; the others skip
it. A sealer that crashes mid-run leaves nothing half done, and the next run continues.

## Watch the backlog

```ts
const health = await audit.health();
// { sealing, pending, oldestPendingMs, problems }
```

Alert when `oldestPendingMs` passes about 60 000 (one minute): the sealer is not running, or
cannot keep up.

## Sealing inline

```ts
auditeur({ ..., sealing: 'inline' });
```

Each write seals its own entries before its transaction commits. There is no unsealed window,
and nothing to run. The cost: writes for one tenant run one at a time, because each holds the
tenant's chain head until it commits. Use it for small apps that cannot run anything outside
requests. With the least-rights roles, inline sealing needs `auditeur generate --roles --inline`.

## What `sequence` proves

`sequence` shows that no sealed entry is missing and none was added later out of order. It is
the order of sealing, not the exact order things happened: a transaction that started earlier
but committed later gets a later sequence. `occurredAt` and `recordedAt` carry the time.
