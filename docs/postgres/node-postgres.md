# node-postgres

`@auditeur/postgres/pg` works with [node-postgres](https://node-postgres.com) (`pg` 8.11 or
later), on a `Pool`.

## The tables

Write the migrations for your migrator, or let Auditeur apply them. See
[setting up Postgres](setup.md#with-plain-sql).

## The instance

```ts
import { pgAdapter } from '@auditeur/postgres/pg';
import { auditeur } from 'auditeur';
import pg from 'pg';

export const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });

const database = pgAdapter(pool);

export const audit = auditeur({
  database,
  events: [MemberRoleUpdated],
  keys: { kek: process.env.AUDITEUR_KEK! },
});

// Types `tx` in `Event.log()` as a pg client.
declare module 'auditeur' {
  interface Register {
    database: typeof database;
  }
}
```

Options:

- `schema`: the Postgres schema of the tables, when you made them with `--schema`.
- `prepare: false`: turns off prepared statements, for a pooler in transaction mode that does
  not support them (PgBouncer before 1.21, or without `max_prepared_statements`).

## Logging

node-postgres leaves transactions to your SQL. Take a client from the pool, and pass it as `tx`
between `begin` and `commit`:

```ts
const client = await pool.connect();

try {
  await client.query('begin');
  await client.query('update members set role = $1 where id = $2', ['admin', member.id]);

  await MemberRoleUpdated.log({
    tx: client,
    target: { id: member.id, name: member.name },
    affectedUser: { id: member.id, email: member.email, name: member.name },
    changes: { before: { role: member.role }, after: { role: 'admin' } },
  });

  await client.query('commit');
} catch (error) {
  await client.query('rollback');
  throw error;
} finally {
  client.release();
}
```

Pass the same client that ran the change. A `pool.query()` call runs on any free connection,
outside your transaction, so its change and the entry would commit apart.

`Event.deny()` and Auditeur's own work, such as sealing, take a client of their own from the
pool, so a denial is kept even when your transaction rolls back.

## What to know

- **Speed.** Auditeur's queries run as prepared statements, so an entry adds about 1.4 ms at
  p50. See [performance](performance.md).
- **Unaudited-change detection** watches every client the pool hands out, `pool.query()`
  included. A client made with `new pg.Client()`, or a second pool, is not watched. See
  [unaudited changes](unaudited-changes.md).
