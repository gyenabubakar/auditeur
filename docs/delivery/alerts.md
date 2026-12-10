# Alerts and coalescing

## Alerts

An alert rule sends matching entries somewhere as they are sealed, for every tenant. Rules
live in code, not the database, so a change to what is alerted on goes through review.

```ts
import { auditeur, defaultAlerts } from 'auditeur';
import { webhook } from 'auditeur/destinations';

const security = webhook({ url: 'https://hooks.example.com/sec', secret: process.env.SEC! });

const audit = auditeur({
  /* … */
  alerts: [
    ...defaultAlerts({ destination: security }),
    { id: 'big-refund', filter: 'action:billing.refunded', destination: security, throttle: '10m' },
  ],
});
```

- `id` keeps the rule's place in each tenant's log: renaming a rule starts it again from now.
- `filter` picks entries; `when` is an extra check in code, on the entry with personal data
  masked.
- `throttle` (`30s`, `5m`, `1h`) sends at most once per tenant in that time. Matches in between
  are dropped, not queued: an alert says "look now", and the log keeps every entry.

A new rule alerts on what is sealed after its first run, not on the past. The worker that runs
streams runs the rules too (see [Running the workers](workers.md)), and a batch for a rule has
`streamId` set to `alert:<id>`.

`defaultAlerts()` has rules for: a role raised to admin, MFA turned off, an API key given more
scopes, impersonation, a log export, and a failing stream.

## Coalescing

A flood of the same event, such as failed logins from one IP, can fill the log with copies.
Coalescing writes the first few in full, counts the rest, and writes one summary entry with the
exact count when the window ends.

```ts
import { defineEvent } from 'auditeur';

const LoginFailed = defineEvent('auth.login_failed', {
  standalone: true,
  coalesce: { key: (e) => [e.origin?.ip ?? null], after: 3, window: '10m' },
});
```

- `key` says which entries count as the same; entries with other keys are counted apart.
- `after` entries per key and window are written in full.
- `window` is a fixed slot: `10m` means 10:00–10:10, 10:10–10:20 and so on.

When a window with more than `after` entries ends, the next run of the delivery worker
(`deliver()` or `startDelivery()`, see [Running the workers](workers.md)) writes an
`audit_log.coalesced` entry with the count, how many were held back, the first and last time,
and `keyHash`, a keyed hash of the key. The key itself is never stored: it may hold an IP or an
email, and erasing that person could not reach a copy kept outside their entries. To see whose
entries were grouped, read the entries written in full in that window. The count
is counted in each write's transaction, so a write that rolls back is not counted (except with
[split storage](split-storage.md)).

The worker runs in your app, not in `auditeur seal`: it needs your event definitions and keys.
With coalescing on, run it even if you have no streams or alerts, or windows are never closed.

A held-back entry is not in the log: only its count is. Use coalescing for noise, not for
events you may need one by one.
