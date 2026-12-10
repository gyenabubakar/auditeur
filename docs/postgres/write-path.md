# The write path

What happens when you call `MemberRoleChanged.log({ tx, ... })` on Postgres.

## In your transaction

1. **Validate and build.** The input is checked against the event's schemas. Secrets are masked,
   and personal data is encrypted with the key of the person it belongs to.
2. **Keys (one query).** The keys this entry needs are read, or created, in your transaction.
   A key created in a transaction that rolls back is gone with it.
3. **The entry (one query).** A single statement writes the entry, the people it mentions
   (for subject export and erasure), an HMAC of each email (so a person can be found by email
   without storing it), the idempotency key, and the entry's place in the sealer's queue.

If your transaction rolls back, nothing of the entry is left. If it commits, the entry commits
with it. There is no moment where one exists without the other.

A denial (`Event.deny()`) is written in a transaction of its own, so it is kept even when the
business transaction rolls back.

## Idempotency

An entry with an `idempotencyKey` already used in its tenant is not written again: `log()`
returns the original. This never raises an error inside your transaction, so the transaction
keeps working. Two transactions that use the same key at once: the second waits for the first,
then gets its entry.

## What is stored

- `body`: the entry, as canonical JSON (RFC 8785), byte for byte. This is what the hash chain
  covers. Personal data in it is encrypted.
- Search columns (action, actor id, target, outcome, changed fields, …): copies of body fields,
  ids only, never personal data.

## Insert-only

Triggers refuse `UPDATE`, `DELETE` and `TRUNCATE` on `auditeur_events`, `auditeur_seals`,
`auditeur_checkpoints`, `auditeur_anchor_receipts`, `auditeur_purges`,
`auditeur_purge_steps`, `auditeur_erasures` and `auditeur_certificates`. The one exception is the purge function, which deletes entries past
their retention, and only the ones a signed purge record lists
([retention and purge](../privacy/retention.md)). Holds can be released, never changed or
deleted. The triggers stop mistakes and bugs. They do not stop a database owner, who can drop a trigger: the
hash chain and, later, signed checkpoints are what show that kind of change. See
[hardening with roles](roles.md) for the next layer.

## Prepared statements

The `pg` binding runs Auditeur's queries as named prepared statements, which roughly halves the
time a write adds. Behind a pooler in transaction mode that does not support prepared statements
(PgBouncer before 1.21, or without `max_prepared_statements`), turn them off:

```ts
import { pgAdapter } from '@auditeur/postgres/pg';

pgAdapter(pool, { prepare: false });
```

Drizzle's own driver cannot run raw queries as named statements, so the Drizzle binding is
slower by about 0.8 ms per write. See [performance](performance.md), and the pages for
[Drizzle](drizzle.md) and [node-postgres](node-postgres.md).
