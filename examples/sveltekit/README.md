# Auditeur example: SvelteKit, Drizzle and Postgres

A members page. Changing a member's role writes an audit entry in the same transaction as the
change. A member who is not an admin gets a denial entry instead. A sealer, in a process of its
own, links each entry into the tenant's hash chain and signs checkpoints. The page verifies the
chain with the public key only: the web app never holds the private signing key.

Where to look:

- `src/lib/server/members.ts`: the service layer. The role change and its entry commit together.
- `src/lib/server/audit/`: the events, the instance, and a list of recent entries.
- `src/lib/server/db/schema.ts`: the app's tables, with Auditeur's re-exported for drizzle-kit.
- `drizzle/`: the migrations. `*_auditeur-triggers` and `*_auditeur-checkpoints-triggers` were
  written by `auditeur generate --orm drizzle`.
- `compose.yaml`: the `sealer` service runs `auditeur seal --watch` with the signing key.

## Run it

In this folder, make a `.env` and fill it in, as the comments in it show (a KEK, and a signing
key pair from `auditeur keys generate`):

```bash
cp .env.example .env
```

Then start Postgres, the app (which applies the migrations first) and the sealer:

```bash
docker compose up --build
```

Open http://localhost:3000. Change a role as Ada (an admin), then try one as Alan (a viewer).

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
