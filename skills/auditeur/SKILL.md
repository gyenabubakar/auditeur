---
name: auditeur
description: Auditeur audit logging for TypeScript apps on Postgres, MySQL or SQLite. Use when adding audit logs or an audit trail to an app, setting up Auditeur, logging or defining Auditeur events, or changing code that imports `auditeur`, `@auditeur/postgres`, `@auditeur/mysql` or `@auditeur/sqlite`.
---

# Auditeur

Auditeur writes each **audit entry** in the **same transaction** as the change it records, chains
the entries by hash, and signs the chain. An audit entry answers "who did what, to what, and was
it allowed", for an admin, an auditor or a customer's security team. It is not an activity feed,
an error log or analytics.

The docs are at https://auditeur.gyen.dev/docs/. When this skill and the
docs disagree, the docs win.

## Setting up Auditeur across an app

Work through these steps in order. Each ends on a condition you can check.

### 1. Survey the app

Find out, from the code:

- **The database access.** Auditeur needs one of these. Drizzle means `drizzle-orm` 1.0
  (`1.0.0-rc.6` or later):

  | Database              | Package              | Drivers                                                                |
  | --------------------- | -------------------- | ---------------------------------------------------------------------- |
  | Postgres 15 to 18     | `@auditeur/postgres` | Drizzle on `drizzle-orm/postgres`; `pg` on a `pool.connect()` client   |
  | MySQL 8.0.19 or later | `@auditeur/mysql`    | Drizzle on `drizzle-orm/mysql2`; `mysql2/promise` on a pool connection |
  | SQLite file, or Turso | `@auditeur/sqlite`   | Drizzle on `drizzle-orm/libsql`; `@libsql/client`                      |

  Drizzle on another driver (`drizzle-orm/node-postgres`, `drizzle-orm/postgres-js`,
  `drizzle-orm/better-sqlite3`), Prisma, Kysely, postgres.js, `better-sqlite3`, D1 and MariaDB
  are not supported. Stop and tell the user which one the app uses.

  The examples here use Postgres. For MySQL and SQLite, read
  https://auditeur.gyen.dev/docs/mysql/ or https://auditeur.gyen.dev/docs/sqlite/ first: the
  tables are made with `auditeur migrate`, and `dev.auditedTables` is not available.

- **The tenant and the user.** Where a request learns its organization or workspace (the
  tenant) and the signed-in user. A single-tenant app uses one fixed tenant id.
- **The migration tool**: drizzle-kit, or plain SQL files.
- **Where server code runs**: a long-running server, or serverless (Vercel, Cloudflare Workers).
- **Integrations**: better-auth, Stripe or Polar, which have ready-made events.

Done when you can name the adapter, the migration tool, where the tenant and actor come from,
and how the sealer will run.

### 2. Install and create the tables

Follow [references/setup.md](references/setup.md). Done when `npx auditeur health --url
"$DATABASE_URL"` exits 0.

### 3. Create the instance

One module the whole server imports, for example `src/server/audit.ts`:

```ts
import { drizzleAdapter } from '@auditeur/postgres/drizzle';
import { auditeur } from 'auditeur';
import { AUDITED_TABLES, EVENTS } from './audit-events';
import { db } from './db';

export const audit = auditeur({
  database: drizzleAdapter(db),
  events: EVENTS,
  keys: { kek: process.env.AUDITEUR_KEK! },
  signing: {
    publicKeys: {
      [process.env.AUDITEUR_SIGNING_KEY_ID!]: process.env.AUDITEUR_SIGNING_PUBLIC_KEY!,
    },
  },
  dev: process.env.NODE_ENV !== 'production' && { auditedTables: AUDITED_TABLES },
});
```

With node-postgres, `pgAdapter(pool)` from `@auditeur/postgres/pg`. On MySQL,
`mysql2Adapter(pool)` from `@auditeur/mysql/mysql2` or `drizzleAdapter(db)` from
`@auditeur/mysql/drizzle`. On SQLite, `libsqlAdapter(client)` from `@auditeur/sqlite/libsql` or
`drizzleAdapter(db)` from `@auditeur/sqlite/drizzle`; for a database file, wrap the app's client
in `waitingClient()` from `@auditeur/sqlite/libsql` and use it for every query, or writes can be
lost. `events` is an object of
every event the app writes, catalog ones included, keyed by the name you call it with, such as
`audit.log.MemberRoleUpdated()`. An event that isn't listed has no method, so a typo or a
missing event is a compile error. `tx` is typed by the instance. Keep the events
and `AUDITED_TABLES` (the tables whose changes must be audited) in one module next to it.

Done when the server starts with the instance imported.

### 4. Set the context for every request

`tenantId` and `actor` come from `audit.context.run()`, so each `audit.log.Event()` call doesn't repeat
them. Wrap each request once, where the app already knows the user (middleware, a server hook,
a route wrapper):

```ts
return audit.context.run(
  {
    tenantId: session.orgId,
    actor: { type: 'user', user: { id: user.id, email: user.email, name: user.name } },
    requestId: request.headers.get('x-request-id'),
    origin: { ip: clientIp, userAgent: request.headers.get('user-agent') },
  },
  () => handle(request),
);
```

Other actors: `{ type: 'api_key', key: { id, name }, issuedBy: { id } }`, `{ type: 'system',
name: 'nightly-cleanup' }` for jobs, `{ type: 'agent', name, onBehalfOf: { id } }` for an AI
agent, `{ type: 'impersonation', operator, subject }` for support staff acting as a user, and
`{ type: 'anonymous' }` before sign-in. Take the tenant from the session, never from the
request body. Done when every request path and every job runs inside a context.

### 5. Build the inventory

Find every place the app changes something an admin or an auditor would ask about. Search for
the writes themselves (`insert`, `update`, `delete`, `.set(`, `pool.query(` with a write), not
for route names. Cover at least:

- sign-in, sign-out, failed and blocked sign-ins, MFA, password and email changes;
- members, invitations, roles and permissions; API keys; support impersonation;
- billing and plan changes; workspace and security settings;
- data exports, imports and deletions.

For each, pick a **catalog event** when one fits, else define one. See
[references/events.md](references/events.md) for the catalog and `defineEvent()`.

Done when every write to a table holding those things is in the inventory, with its event or a
one-line reason it isn't audit-worthy.

### 6. Show the inventory to the user

List each change, its file, and the event it will log. Wait for the user's OK before writing
code. Change the list as they ask.

### 7. Log each event

Call `audit.log.Event()` inside the transaction that makes the change, with `tx`:

```ts
await db.transaction(async (tx) => {
  await tx.update(members).set({ role: 'admin' }).where(eq(members.id, member.id));

  await audit.log.MemberRoleUpdated({
    tx,
    target: { id: member.id, name: member.name },
    affectedUser: { id: member.id, email: member.email, name: member.name },
    changes: { before: { role: member.role }, after: { role: 'admin' } },
  });
});
```

- **Read `before` inside the transaction**, with `for update` when the row may change
  concurrently, so `before` is what this change really replaced.
- **A refused action** (no permission) is logged with `audit.deny.Event({ ..., reason })`, outside any
  transaction: it commits on its own, even when the request fails. It takes a second
  connection: with a pool of one connection, call it after the transaction ends. On SQLite,
  always call it after the transaction ends. Writes with `tx` need no second connection.
- **An event with no write of its own**, such as a failed sign-in, is defined with
  `standalone: true` and logged without `tx`.
- **With node-postgres**, `tx` is the `pool.connect()` client between `begin` and `commit`.
- Code that changes several rows logs one entry per thing an auditor would count.

Done when every inventory item logs its event, and the type checker passes.

### 8. Run the sealer

Entries become tamper-evident when the sealer links them into the chain. Set it up as
[references/setup.md](references/setup.md#run-the-sealer) says, with the signing key in the
sealer's process only. Done when `npx auditeur health --url "$DATABASE_URL"` shows no unsealed
backlog after a write.

### 9. Check coverage

With `dev: { auditedTables }` set, a transaction that changes an audited table and writes no
entry is reported: `onMissing: 'warn'` (the default) or `'throw'`. In tests, call
`database.expectEveryMutationAudited()` on the adapter after the code under test. Run the app's
tests. Done when they pass with no unaudited-change report.

## Rules that hold everywhere

- **Personal data** goes through the event's privacy markers, never into a plain field:
  `pii('affectedUser')` (or `'actor'`, `'target'`) for data about a person, `sensitive()` for
  free text an admin might need to redact, `secret()` for tokens and passwords, which are never
  stored. Catalog events already mark theirs.
- **Extra data** goes in the event's `metadata` schema. Never add columns to, or write to, the
  `auditeur_*` tables yourself.
- **The KEK** (`AUDITEUR_KEK`) and the private signing key live in the secret store. The web app
  gets the KEK and the public signing keys; only the sealer and the purge job get the private
  signing key.
- **Turn `dev` off in production**: it parses every statement the app runs.
