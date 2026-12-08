# Hardening with roles

Many setups run everything as one database user, often the owner of every table (Supabase,
Neon and PlanetScale do this by default). The insert-only triggers still apply, but an owner can
drop them. Separate roles close that gap for everything except a superuser or the owner.

```bash
npx auditeur generate --roles --out migrations
```

`auditeur-roles.sql` creates two roles, with no login, and grants:

| Role                        | Can                                                                                                                                      |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `auditeur_writer` (the app) | insert and read entries, keys, subject rows and the sealer's queue; read seals, heads, checkpoints and anchor receipts, to verify        |
| `auditeur_sealer`           | read entries and the queue, insert seals, remove sealed entries from the queue, move chain heads, insert checkpoints and anchor receipts |

Neither can update, delete or truncate entries, seals, checkpoints or receipts. The app can read
checkpoints but not write one: only the sealer signs. Grant the roles to your login roles:

```sql
grant auditeur_writer to app_user;
grant auditeur_sealer to sealer_user;
```

The tables must be owned by another role, the one that runs migrations. An app that connects as
the owner keeps every right, whatever is granted.

With inline sealing, the app seals too: add `--inline` so `auditeur_writer` gets the sealer's
rights on seals and chain heads.

## The limit

A database owner or superuser can still drop triggers and change rows. Roles and triggers stop
mistakes, bugs and a compromised app; they do not stop a hostile administrator. The hash chain
makes such a change visible, and anchoring signed checkpoints outside the database is what
proves it.
