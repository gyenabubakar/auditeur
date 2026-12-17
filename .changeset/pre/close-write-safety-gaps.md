---
'auditeur': minor
'@auditeur/postgres': minor
---

Three gaps in write safety are closed. With split storage, `erase()` destroys the person's keys in one app-database transaction that first waits for writes that read them, and if an entry that mentions the person is in the outbox by then, it undoes itself, copies the outbox again and retries (up to 5 times, then `AuditAdapterError`), so the count and the holds check include that entry. A write outside a transaction (`deny()`, `standalone: true` events) now reads its keys and inserts in one short transaction of its own on a single connection, so a purge cleanup waits for it. A write takes the tenant's key lock before it inserts new directory rows (and only then), so transactions that insert them in opposite order no longer deadlock; the purge cleanup retries a batch that Postgres ends with a deadlock. The purge cleanup also no longer waits for a write that is using a person's key: it keeps that person's key and directory rows, so it cannot deadlock with a transaction that writes for several people. A write that loses the race to create a person's key, and then finds the winning key destroyed by an erasure, creates the key itself instead of failing with "No subject key".

Database adapters have a new optional `ownTransaction()`. Adapters used as the app database of split storage need `destroySubjectKeys()`.
