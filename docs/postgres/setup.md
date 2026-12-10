# Setting up Postgres

`@auditeur/postgres` stores entries in Postgres 15 to 18. It works through
[node-postgres](https://node-postgres.com) (`pg`) or Drizzle's own Postgres driver
(`drizzle-orm/postgres`).

```bash
npm install auditeur @auditeur/postgres
```

## 1. Create the tables

Every name Auditeur creates starts with `auditeur_`, so it never collides with your own tables.
The tables belong to Auditeur: do not edit them. Put extra data in an event's `metadata`, where
it is validated, hashed, and can be encrypted. A column you add yourself is not covered by the
hash chain, cannot be erased, and an added `NOT NULL` column with no default makes every write
fail. Auditeur checks the tables before its first write and refuses to write if they are wrong.

### With Drizzle

Re-export the tables from your schema, so drizzle-kit creates and upgrades them with yours:

```ts
// src/db/schema.ts
export * from '@auditeur/postgres/drizzle/schema';
```

drizzle-kit cannot make triggers, so Auditeur's insert-only triggers go in a custom migration:

```bash
npx drizzle-kit generate
```

```bash
npx drizzle-kit generate --custom --name=auditeur-triggers
```

```bash
npx auditeur generate --orm drizzle --out drizzle/<the folder it made>/migration.sql
```

```bash
npx drizzle-kit migrate
```

When an Auditeur upgrade adds to the tables, `drizzle-kit generate` shows the change like any
other. Auditeur only ever adds: tables, columns with defaults, indexes. It never renames, drops
or changes a column's type, so drizzle-kit never proposes dropping anything of Auditeur's.

A later version can also add triggers. Write only the new ones with `--from`, the schema version
your database is at (`npx auditeur health` says when it is behind), into a new custom migration:

```bash
npx drizzle-kit generate --custom --name=auditeur-triggers-upgrade
```

```bash
npx auditeur generate --orm drizzle --from <your version> --out drizzle/<the folder it made>/migration.sql
```

Version 1 is the only version so far, so there is nothing to upgrade yet.

To keep the tables in a Postgres schema of their own, export what `auditeurTables` returns,
`auditeurSchema` included, and give the adapter the same name:

```ts
import { auditeurTables } from '@auditeur/postgres/drizzle/schema';

export const { auditeurSchema, auditeurEvents, ...rest } = auditeurTables({ schema: 'audit' });
```

### With plain SQL

Write the migration files and apply them with your migrator (Prisma migrate, Flyway, …):

```bash
npx auditeur generate --out migrations
```

Or let Auditeur apply them. `migrate` keeps track of what it applied, and an advisory lock stops
two deploys from applying it at once:

```bash
npx auditeur migrate --url "$DATABASE_URL"
```

Options for both: `--schema <name>` puts the tables in a Postgres schema, and
`--partition monthly` partitions `auditeur_events` by month (plain SQL only). With partitions,
run `select auditeur_create_partitions();` every month to create the coming months, or
`select <schema>.auditeur_create_partitions();` when you used `--schema`. A month with no
partition yet goes to a default partition, so writes never fail.

## 2. Create the instance

```ts
import { drizzleAdapter } from '@auditeur/postgres/drizzle';
import { auditeur } from 'auditeur';

export const audit = auditeur({
  database: drizzleAdapter(db),
  events: [MemberRoleChanged],
  keys: { kek: process.env.AUDITEUR_KEK! },
});
```

With node-postgres, use `pgAdapter(pool)` from `@auditeur/postgres/pg`, and pass the client of
your transaction as `tx`. Each driver has a page: [Drizzle](drizzle.md) and
[node-postgres](node-postgres.md).

`AUDITEUR_KEK` is 32 random bytes in base64url, from `generateKek()`. Keep it out of the
database, in your secret store. It wraps every data key, so losing it loses every encrypted value.
To replace it, see [rotating the KEK](rotating-the-kek.md).

## 3. Seal

Entries become tamper-evident when the sealer links them into the hash chain. See
[running the sealer](sealer.md).

## Check it

```bash
npx auditeur health --url "$DATABASE_URL"
```

It prints the unsealed backlog and anything wrong with the tables, and exits with 1 if
something is wrong.
