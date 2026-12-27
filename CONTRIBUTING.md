# Contributing to auditeur

## Rules every change must keep

A change that breaks one of these is not merged, whatever else it adds.

1. **No silent loss.** `log()` either commits with the transaction or throws. There is no
   fire-and-forget mode.
2. **Insert-only.** No code path issues `UPDATE` or `DELETE` on `auditeur_events`, with one
   exception: the retention purge, which writes a signed record of what it removed.
3. **Secrets never reach storage.** A `secret()` field is masked before it is encoded.
4. **Personal data is always encrypted at rest**, under a key that can be destroyed.
5. **Every read of the log is itself logged.**
6. **No reads without a tenant**, unless the caller holds an explicit cross-tenant permission.
7. **Use a good package instead of writing our own, when one does the job as well.** It must
   run on every supported runtime (no Node-only APIs such as `node:crypto` or `Buffer`), ship
   ES modules, and have few or no dependencies of its own. Pin the exact version of one that
   rarely releases. Keep our own code where a package would change output the hash chain
   depends on, such as `canonicalize.ts`. Core itself uses only Web-standard APIs, plus
   `AsyncLocalStorage`, which Cloudflare Workers provide with the `nodejs_compat` flag. See
   [ADR 006](./spec/adr/006-esm-only-web-apis.md) for the packages core uses today.
8. **Every adapter passes the same conformance suite.** An adapter that cannot keep a
   guarantee must say so, and core must refuse the feature instead of faking it.

The stored format is described in [`spec/entry-v1.md`](./spec/entry-v1.md), and it is final:
no change may break entries that are already stored, or change a test vector in
[`spec/vectors/`](./spec/vectors/). A breaking change needs a new format version, read
alongside version 1.

Decisions are recorded in [`spec/adr/`](./spec/adr/). A new design question gets an ADR before
the work that depends on it starts.

## Setup

You need Node 24 or newer and pnpm (the version is pinned in `package.json`, so Corepack picks
it up).

```bash
pnpm install
```

The shadcn-svelte blocks' component tests run in a real browser. Install Chromium for them
once:

```bash
pnpm --filter @auditeur/shadcn-svelte exec playwright install chromium
```

## Checks

```bash
pnpm check
```

This formats, type-checks, lints, looks for unused code and duplication, and runs the tests.
CI runs the same checks with `pnpm check:ci`, which only reports.

The Postgres tests are skipped unless `AUDITEUR_PG_URLS` is set. `pnpm test:pg` sets it for the local
Postgres 15 to 18 servers, as CI does:

```bash
pnpm db:up
```

```bash
pnpm test:pg
```

The MySQL tests work the same way, with `AUDITEUR_MYSQL_URLS`:

```bash
pnpm test:mysql
```

The SQLite tests need no server, so `pnpm test` runs them.

Core's tests also run on every supported runtime. To run them yourself, from `packages/core`:

```bash
pnpm test:bun
```

```bash
pnpm test:deno
```

```bash
pnpm test:workers
```

## Commits

Commit messages follow [Conventional Commits](https://www.conventionalcommits.org), with a
scope from `commitlint.config.js`, such as `feat(core): add diff()`.

## Releases

A change that users will notice needs a changeset:

```bash
pnpm changeset
```

When changesets reach `main`, a bot opens a "version packages" pull request. Merging it stages
the release on npm, and a maintainer approves it there with 2FA.

Every release is signed with npm provenance, which links each package to the commit and the
workflow that built it. npm only signs releases from a public repo, so the release fails while
the repo is private, rather than publishing without it.

## Security

Report vulnerabilities privately, as [SECURITY.md](SECURITY.md) says, not in an issue.
