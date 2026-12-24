# Installing Auditeur

Full guides: [setup](https://auditeur.gyen.dev/docs/getting-started/setup/),
[sealer](https://auditeur.gyen.dev/docs/production/sealer/),
[signing](https://auditeur.gyen.dev/docs/integrity/signing/).

```bash
npm install auditeur @auditeur/postgres
```

With MySQL, install `@auditeur/mysql mysql2` instead of `@auditeur/postgres`. With SQLite or Turso,
install `@auditeur/sqlite @libsql/client`. Use the app's own package manager.

## Make the keys

The KEK wraps every data key. Losing it loses every encrypted value:

```bash
npx auditeur keys kek
```

The signing key signs checkpoints of the chain. It prints a key id, the private key, and the
public key as a JWK:

```bash
npx auditeur keys generate
```

Ask the user to put them in the app's secret store, as `AUDITEUR_KEK`,
`AUDITEUR_SIGNING_KEY_ID`, `AUDITEUR_SIGNING_KEY` (private) and `AUDITEUR_SIGNING_PUBLIC_KEY`
(the JWK's `x`). Add the names, with no values, to `.env.example` if the app has one. Never write a
key into a tracked file.

## Create the tables

Every table is named `auditeur_*`. They belong to Auditeur.

On MySQL and SQLite, run `npx auditeur migrate --url "$DATABASE_URL"`, or put the output of
`npx auditeur generate --database mysql` (or `sqlite`) in a custom migration of drizzle-kit. The two
parts below are for Postgres.

### With drizzle-kit

Re-export the tables from the app's schema, so drizzle-kit creates and upgrades them:

```ts
// the file drizzle.config.ts points `schema` at
export * from '@auditeur/postgres/drizzle/schema';
```

Then generate the tables, and the insert-only triggers in a custom migration (drizzle-kit can't
make triggers):

```bash
npx drizzle-kit generate
npx drizzle-kit generate --custom --name=auditeur-triggers
npx auditeur generate --orm drizzle --out drizzle/<the folder it made>/migration.sql
npx drizzle-kit migrate
```

### With plain SQL

Write the migration files for the app's migrator:

```bash
npx auditeur generate --out migrations
```

Or let Auditeur apply them: `npx auditeur migrate --url "$DATABASE_URL"`.

## Run the sealer

Pick by where the app runs. The private signing key goes to this process only,
and to the purge job if the app has one. Never to the web app.

- **A long-running server**: a separate process.

  ```bash
  AUDITEUR_SIGNING_KEY=… npx auditeur seal --watch --url "$DATABASE_URL" --key-id "$AUDITEUR_SIGNING_KEY_ID"
  ```

  Add it where the app defines its processes: `compose.yaml`, a `Procfile`, a second service.

- **Serverless**: a cron route or a scheduled function that calls `audit.seal()`, built from
  its own `auditeur()` instance with `signing.current`:

  ```ts
  const sealer = auditeur({
    database,
    events: EVENTS,
    keys: { kek: process.env.AUDITEUR_KEK! },
    signing: {
      current: {
        keyId: process.env.AUDITEUR_SIGNING_KEY_ID!,
        privateKey: process.env.AUDITEUR_SIGNING_KEY!,
      },
    },
  });

  const run = await sealer.seal({ limit: 1000 });
  // run.more === true: entries were left behind, so run again sooner
  ```

  On Cloudflare Workers, make it a second Worker with a Cron Trigger, so the web Worker never
  holds the private key.

- **A small app that can run nothing outside requests**: `sealing: 'inline'` in `auditeur()`.
  Writes for one tenant then run one at a time. Checkpoints still need a process with the
  signing key.

## Check

```bash
npx auditeur health --url "$DATABASE_URL"
```

It exits 1 when the tables are wrong. It does not fail when the sealer is behind: watch `Oldest unsealed`
yourself.
