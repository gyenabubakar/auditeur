# Unaudited changes (dev only)

The easiest way to lose audit coverage is new code: a cron job or an endpoint that changes
data and never logs an event. Auditeur can watch for it while you develop and test.

```ts
import { drizzleAdapter } from '@auditeur/postgres/drizzle';
import { auditeur } from 'auditeur';

auditeur({
  database: drizzleAdapter(db),
  events: EVENTS,
  keys: { kek },
  dev: { auditedTables: ['members', 'api_keys'], onMissing: 'throw' },
});
```

From then on, a transaction that inserts, updates, deletes, merges or truncates one of
`auditedTables` and commits with no audit entry written in it is reported, with the table and
a stack:

- `onMissing: 'warn'` (the default): the transaction commits, and `console.warn` names the table
  and the stack, once per table and stack.
- `onMissing: 'throw'`: the transaction does not commit, and the app gets an `AuditError` where
  it commits.

An entry counts when it is written in the same transaction: `Event.log({ tx, ... })`, or the
outbox write with split storage, or a coalesced entry held back. A transaction that rolls back
is not reported, and neither is a savepoint that rolls back. An entry written in a savepoint
that rolls back does not count.

A change made outside any transaction (`db.update(...)` or `pool.query(...)` on its own) can
never have an entry in its transaction. It is always reported: in `throw` mode, it is refused
before it runs.

It is off unless you pass `dev`, and nothing reads `NODE_ENV`. Never turn it on in production:
it parses every statement the app runs.

## How it sees your queries

Your queries do not go through Auditeur, so `auditeur()` hooks the binding's pool once, at
startup:

- **`pg`**: it wraps `query` on each client the pool hands out, so `pool.query()` and
  `pool.connect()` are both seen. It follows `begin`, `commit`, `rollback` and savepoints from
  the statements. In `throw` mode, a `commit` with no entry is sent as `rollback` instead, and
  the `query()` call rejects.
- **Drizzle**: it wraps `db.$client`'s `query` and `transaction`. Each `db.transaction()`
  callback gets a connection that records its statements, nested transactions included. In
  `throw` mode, the error is thrown at the end of the callback, so Drizzle rolls back. Stacks
  point to the code that opened the transaction, as the app's frames are lost once a Drizzle
  query is awaited.

Only the pool given to the adapter is watched. A second pool, or a client made with
`new pg.Client()`, is not.

## In tests

`expectEveryMutationAudited()` on the adapter throws, listing each change with no entry since
the last call, in either mode:

```ts
import { pgAdapter } from '@auditeur/postgres/pg';
import { auditeur } from 'auditeur';

const database = pgAdapter(pool);
const audit = auditeur({ database, ..., dev: { auditedTables: ['members'] } });

await nightlyJob();

database.expectEveryMutationAudited();
```

## What it misses

It is a heuristic. It reads statement verbs and the table names after them, not full SQL:

- **Table names only.** `auditedTables` are matched without the schema, so `members` matches
  `members`, `app.members` and `"app"."members"`. Unquoted names are matched in lowercase;
  quote a name in your SQL, such as `"ApiKeys"`, and list it as written, `ApiKeys`.
- **Changes it cannot see.** Changes made by triggers, functions (`select archive_member($1)`),
  rules, views that write to an audited table, `copy`, and, with Drizzle, `bulkUpdate()`.
- **Drizzle's `db.batch()`** runs outside a transaction the detector can see, so its changes to
  an audited table are always reported, even when the batch also writes an entry; in `throw`
  mode they are refused. Use `db.transaction()` for audited changes.
- **Any entry counts.** It checks that the transaction wrote an entry, not that the entry is
  about the change.
- **Statements that fail** still count as changes, since they are recorded before they run.
  With `pg`, a transaction whose change failed and that the app still ends with `commit`
  (which Postgres turns into a rollback) is reported.
