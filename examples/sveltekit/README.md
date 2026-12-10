# Auditeur example: SvelteKit, Drizzle and Postgres

A members page behind a sign-in (better-auth, email and password). Changing a member's role
writes an audit entry in the same transaction as the change. A member who is not an admin gets
a denial entry instead. Sign-ups, sign-ins, failed sign-ins, sign-outs and password changes
are logged too. A sealer, in a process of its own, links each entry into the tenant's hash chain and signs checkpoints. The page verifies the
chain with the public key only: the web app never holds the private signing key.

Where to look:

- `src/lib/server/members.ts`: the service layer. The role change and its entry commit together.
- `src/lib/server/auth.ts`: better-auth, with the `auditeur()` plugin from
  `auditeur/integrations/better-auth` writing sign-ups, sign-ins, failed sign-ins, sign-outs,
  password changes and ended sessions. Only the three example members can sign up, and each signs in as the member with the
  same email and id. `src/hooks.server.ts` puts that member in `locals`.
- `src/lib/server/audit/`: the events, the instance, and `reader.ts`, which reads the log as
  the signed-in member. `authorize` in `audit.ts` decides who reads what: admins read
  everything, editors read with personal data hidden, viewers read nothing.
- `src/routes/audit/`: the audit log page, built from the shadcn-svelte blocks in
  `src/lib/components/` (installed with `shadcn-svelte add` from this repository's registry).
  `audit.remote.ts` reads pages through a remote function, and gives the presets: the app's
  pack, then SOC 2's. `export/+server.ts` streams the CSV export. The page also shows whether
  the chain verifies.
- `src/routes/audit/streams/`: the log streams page, for admins, through remote functions.
- `e2e/`: Playwright tests of both pages, on the built app. They sign the members up with a
  test password, so run them on a fresh database, not the one you signed up on:
  `DATABASE_URL=<a fresh, migrated database> pnpm test:e2e`, after `pnpm build`.
- `src/lib/server/db/schema.ts`: the app's tables, with Auditeur's re-exported for drizzle-kit.
- `drizzle/`: the migrations. `*_auditeur-triggers` was written by
  `auditeur generate --orm drizzle`.
- `compose.yaml`: the `sealer` service runs `auditeur seal --watch` with the signing key.
- `src/lib/server/jobs/reset-editors.ts`: a nightly job that changes members with no audit
  entry, on purpose. On the dev server, `dev.auditedTables` in `audit.ts` warns about changes
  like it. `pnpm check:unaudited` (with the database up) runs the job with the check in `throw`
  mode, and shows it caught and rolled back.
- `accessPack` in `src/lib/server/audit/events.ts`: the app's own compliance pack.
  `pnpm check:coverage` fails until a role change and a refused one have been logged in the last
  90 days, and fails again if someone removes either `log()` call.

## Run it

In this folder, make a `.env` and fill it in, as the comments in it show (a better-auth secret,
a KEK, and a signing key pair from `auditeur keys generate`):

```bash
cp .env.example .env
```

Then start Postgres, the app (which applies the migrations first) and the sealer:

```bash
docker compose up --build
```

Open http://localhost:3000. Sign up as ada@example.com (an admin) and change a role. Sign out,
sign up as alan@example.com (a viewer), and try one: it is refused, and the refusal is logged.
Then open **Audit log** to read, filter and export it.

For more to read, write about 150 made-up entries (sign-ins, failed sign-ins, role changes and
refused ones), with the database up and your `.env` filled in:

```bash
pnpm seed
```

To stop everything and delete the data:

```bash
docker compose down -v
```

## Develop

To run the app outside Docker with live reload, build the packages from the repository root
once (`pnpm install && pnpm build`), start only the database, and run the dev server:

```bash
docker compose up -d --wait postgres
```

```bash
pnpm db:migrate
```

```bash
pnpm dev
```

In another terminal, run the sealer, which reads the same `.env`:

```bash
pnpm sealer
```
