# Drizzle

`@auditeur/postgres/drizzle` works with Drizzle's own Postgres driver, `drizzle-orm/postgres`,
from drizzle-orm 1.0 (`1.0.0-rc.6` or later). Drizzle on another driver, such as
`drizzle-orm/node-postgres` or `drizzle-orm/postgres-js`, is not supported.

## The tables

Re-export Auditeur's tables from your schema, then make the triggers in a custom migration. See
[setting up Postgres](setup.md#with-drizzle).

## The instance

```ts
import { drizzleAdapter } from '@auditeur/postgres/drizzle';
import { auditeur } from 'auditeur';
import { drizzle } from 'drizzle-orm/postgres';

export const db = drizzle(process.env.DATABASE_URL!);

const database = drizzleAdapter(db);

export const audit = auditeur({
  database,
  events: [MemberRoleUpdated],
  keys: { kek: process.env.AUDITEUR_KEK! },
});

// Types `tx` in `Event.log()` as this app's transaction.
declare module 'auditeur' {
  interface Register {
    database: typeof database;
  }
}
```

Drizzle's transaction type carries your relations, so it differs from app to app. The
`Register` declaration gives `.log()` yours, and `tx` is then checked like any other field.

When the tables live in a Postgres schema of their own, give the adapter its name:
`drizzleAdapter(db, { schema: 'audit' })`.

## Logging

Pass the `tx` of `db.transaction()`:

```ts
await db.transaction(async (tx) => {
  await tx.update(members).set({ role: 'admin' }).where(eq(members.id, member.id));

  await MemberRoleUpdated.log({
    tx,
    target: { id: member.id, name: member.name },
    affectedUser: { id: member.id, email: member.email, name: member.name },
    changes: { before: { role: member.role }, after: { role: 'admin' } },
  });
});
```

Anything else as `tx`, such as `db` itself, is refused with `AuditAdapterError`.

`Event.deny()` and Auditeur's own work, such as sealing, run on a connection of their own, so a
denial is kept even when your transaction rolls back.

## What to know

- **Speed.** Drizzle's driver cannot run raw queries as prepared statements, so an entry adds
  about 2.2 ms at p50, against 1.4 ms with [node-postgres](node-postgres.md). See
  [performance](performance.md).
- **`db.batch()`** runs outside a transaction that
  [unaudited-change detection](unaudited-changes.md) can see. Use `db.transaction()` for
  audited changes.
- **`bulkUpdate()`** changes are not seen by unaudited-change detection.
- **Stacks** in an unaudited-change report point to the code that opened the transaction, not
  the line that made the change.
