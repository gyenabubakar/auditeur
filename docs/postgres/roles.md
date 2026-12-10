# Hardening with roles

Many setups run everything as one database user, often the owner of every table (Supabase,
Neon and PlanetScale do this by default). The insert-only triggers still apply, but an owner can
drop them. Separate roles close that gap for everything except a superuser or the owner.

```bash
npx auditeur generate --roles --out migrations
```

`auditeur-roles.sql` creates four roles, with no login, and grants:

| Role                        | Can                                                                                                                                                                                                                |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `auditeur_writer` (the app) | insert and read entries, keys, subject rows and the sealer's queue; read seals, heads, checkpoints, receipts, holds, purge records and certificates; manage streams, alert state, coalescing counts and the outbox |
| `auditeur_sealer`           | read entries and the queue, insert seals, remove sealed entries from the queue, move chain heads, insert checkpoints, anchor receipts and certificates                                                             |
| `auditeur_eraser`           | what the writer can, and place and release holds, destroy keys (erase, redact), rewrap keys after a KEK rotation, remove people from the email directory                                                           |
| `auditeur_purger`           | what the writer can, and store purge records and call the purge functions: the only way to delete entries                                                                                                          |

None of them can update, delete or truncate entries, seals, checkpoints, receipts, purge records
or certificates directly. The app can read checkpoints but not write one: only the sealer signs.
Grant the roles to your login roles:

```sql
grant auditeur_writer to app_user;
grant auditeur_sealer to sealer_user;
grant auditeur_eraser to privacy_ops;
grant auditeur_purger to retention_job;
```

Give `auditeur_eraser` only to the people or the admin screen that handle privacy requests,
and `auditeur_purger` only to the retention job, which also holds the signing key.

The tables must be owned by another role, the one that runs migrations. An app that connects as
the owner keeps every right, whatever is granted.

With inline sealing, the app seals too: add `--inline` so `auditeur_writer` gets the sealer's
rights on seals and chain heads.

## The limit

A database owner or superuser can still drop triggers and change rows. Roles and triggers stop
mistakes, bugs and a compromised app; they do not stop a hostile administrator. The hash chain
makes such a change visible, and anchoring signed checkpoints outside the database is what
proves it.
