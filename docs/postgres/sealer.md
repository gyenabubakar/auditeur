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

  return Response.json(run); // { sealed, tenants, more, checkpoints, anchored, anchorErrors, certificates }
}
```

`more: true` means the run's limit left entries behind: run it again sooner.

**The CLI**, as a process of its own:

```bash
npx auditeur seal --watch --url "$DATABASE_URL"
```

The CLI needs no KEK: sealing hashes the stored bytes and never decrypts. With
`AUDITEUR_SIGNING_KEY` and `--key-id` (or `AUDITEUR_SIGNING_KEY_ID`) set, it also signs
checkpoints ([Signing](../integrity/signing.md)) and erasure certificates
([erasure](../privacy/requests.md#the-erasure-certificate)). To send checkpoints to anchors, run the sealer
from your own script with `startSealer()` and the `anchors` option.

The sealer and the [purge job](../privacy/retention.md) are the only processes that need the
private signing key. Run them apart from the web app, so a break-in on the app cannot sign
anything. On Cloudflare Workers, that is a Worker of
its own with a Cron Trigger that calls `audit.seal()`.

Running several sealers is safe. Each tenant is sealed by one sealer at a time; the others skip
it. A sealer that crashes mid-run leaves nothing half done, and the next run continues.

## Watch the backlog

```ts
const health = await audit.health();
// { sealing, pending, oldestPendingMs, problems, signed, anchors, streams, warnings }
```

`streams` lists log streams that are behind, paused or failing (see
[Running the workers](../delivery/workers.md)). `npx auditeur health` shows only the sealer's
part.

Alert when `oldestPendingMs` passes about 60 000 (one minute): the sealer is not running, or
cannot keep up.

## Sealing inline

```ts
import { auditeur } from 'auditeur';

auditeur({ ..., sealing: 'inline' });
```

Each write seals its own entries before its transaction commits. There is no unsealed window,
and nothing to run. The cost: writes for one tenant run one at a time, because each holds the
tenant's chain head until it commits. Use it for small apps that cannot run anything outside
requests. With the least-rights roles, inline sealing needs `auditeur generate --roles --inline`.

Inline sealing does not sign. Checkpoints still come from a sealer process that holds the
signing key: it finds the tenants whose chain moved past their last checkpoint and signs them.

## What `sequence` proves

`sequence` shows that no sealed entry is missing and none was added later out of order. It is
the order of sealing, not the exact order things happened: a transaction that started earlier
but committed later gets a later sequence. `occurredAt` and `recordedAt` carry the time.
