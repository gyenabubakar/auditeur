# The example app, built from the repository so it uses this checkout of Auditeur.
# Built by this folder's compose.yaml, with the repository root as the build context.
FROM node:24-slim

WORKDIR /repo
RUN corepack enable

COPY . .
RUN pnpm install --frozen-lockfile \
  && pnpm --filter auditeur --filter @auditeur/postgres --filter @auditeur/svelte run build \
  # SvelteKit checks the app's env vars while it builds; the real values come at run time.
  && DATABASE_URL=postgres://build BETTER_AUTH_SECRET=build BETTER_AUTH_URL=http://build \
     AUDITEUR_KEK=build AUDITEUR_SIGNING_KEY_ID=build AUDITEUR_SIGNING_PUBLIC_KEY=build \
     pnpm --filter @auditeur/example-sveltekit run build

WORKDIR /repo/examples/sveltekit
ENV NODE_ENV=production PORT=3000
EXPOSE 3000

# Applies the migrations, then starts the server.
CMD ["sh", "-c", "pnpm db:migrate && node build"]
