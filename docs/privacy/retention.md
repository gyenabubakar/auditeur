# Retention and purge

## Tiers

```ts
import { auditeur, defineEvent } from 'auditeur';

auditeur({
  retention: {
    tiers: { critical: '7y', standard: '1y', noisy: '90d' },
    default: 'standard',
  },
});

defineEvent('member.role_updated', { tier: 'critical', ... });
```

Durations are days (`90d`), weeks (`12w`), months (`18m`) or years (`7y`), counted back on the
calendar: a month before 31 March is the last day of February, never early. An event with no
`tier` is in the default one. An event whose tier is not listed fails at startup.

The tier is stored in each entry's body, so it is hashed: changing the tier of a stored entry,
to get it purged early, breaks `verify()`.

Without `retention`, nothing is ever deleted: the first `seal()` of an instance warns once, and
`health()` lists it in its warnings. A retention period nobody chose is hard to defend.

## Purge

```ts
const report = await audit.purge({ tenantId });
// { tiers: [{ tier: 'noisy', before: '…', count: 1200, deleted: 1200, purgeId: 'purge_…' }, …] }
```

For each tier, `purge()` deletes the sealed entries that happened before the tier's cutoff and
that no [hold](./holds.md) covers. `dryRun: true` counts them and deletes nothing. A run deletes
at most 1 000 000 entries per tier (`limit`); run it again for the rest.

**Run it as a job**, never from the web app: it needs the signing key, and a database role
that may delete.

### Signed purge records

Every tier's deletion first stores a signed record (spec section 11): the tenant, the tier, the
cutoff, and the sequences deleted, as ranges. The record and the deletion commit together.

The seals stay. `verify()` sees each deleted entry as a seal without its entry, and accepts it
only when a record that verifies lists its sequence. Someone who deletes rows behind
Auditeur's back cannot make such a record without the signing key, so `verify()` reports
`event_missing`; a record signed with another key is reported as `purge_signature_invalid` or
`purge_unknown_key`. Bundles carry the records too, so `verifyBundle()` works the same way.

### Cleanup

After the delete, the purge cleans up what only the deleted entries needed: their subject
references, idempotency keys and own entry keys, then the keys and email directory rows of
people no remaining entry mentions. It runs in batches of 10 000 entries, each in a short
transaction of its own, so it blocks nothing; on a large purge it takes longer than the delete.

`purge({ cleanUp: false })` deletes and stops there. Run `audit.cleanUpPurges({ tenantId })`
later, such as at a quiet hour. A cleanup cut short (a crash, a deploy) is finished by the next
`purge()` or `cleanUpPurges()`: each purge records its steps, `deleted` then `cleaned`, and a
cleanup starts only once the delete, months dropped included, is done.

### Postgres

Only the `auditeur_purge()` function can delete entries. It runs as the tables' owner, and only
`auditeur_purger` may call it, and the functions that drop months and clean up
([roles](../postgres/roles.md)). It deletes exactly what the stored purge record lists. It uses
the database's own memory settings: it never raises `work_mem`, which in Docker (64 MB of shared
memory by default) could make large parallel joins fail.

With monthly partitions, a month whose every row is purged is dropped whole instead of deleted
row by row. That happens in a second, short transaction, because dropping a partition briefly
locks the table against writes. If a hold is placed in between, the month is left for the next
run.

## Retention report

```ts
await audit.retentionReport({ tenantId });
// tiers: [{ tier: 'noisy', keep: '90d', actions: ['page.viewed'], count: 41000, oldest: '…' }, …]
```

## From the command line

```bash
AUDITEUR_KEK=… AUDITEUR_SIGNING_KEY=… AUDITEUR_SIGNING_KEY_ID=sig_2026_01 \
  npx auditeur purge --tenant acme --retention critical=7y,standard=1y,noisy=90d \
  --default-tier standard --by job:retention
```

Add `--dry-run` to see the counts first. `npx auditeur retention` with the same `--retention`
prints the report.
