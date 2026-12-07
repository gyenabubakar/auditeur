# Auditeur example: SvelteKit, Drizzle and Postgres

A members page. Changing a member's role writes an audit entry in the same transaction as the
change. A member who is not an admin gets a denial entry instead. A background sealer links
each entry into the tenant's hash chain.

Where to look:

- `src/lib/server/members.ts`: the service layer. The role change and its entry commit together.
- `src/lib/server/audit/`: the events, the instance, and a list of recent entries.
- `src/lib/server/db/schema.ts`: the app's tables, with Auditeur's re-exported for drizzle-kit.
- `drizzle/`: the migrations. `*_auditeur-triggers` was written by `auditeur generate --orm drizzle`.
- `src/hooks.server.ts`: starts the sealer.

## Run it

In this folder, make a `.env` and put a key in `AUDITEUR_KEK`, as the comment in it shows:

```bash
cp .env.example .env
```

Then start Postgres and the app, which applies the migrations first:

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
