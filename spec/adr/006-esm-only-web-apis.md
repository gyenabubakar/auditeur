# ADR 006: ESM only, Web APIs only in core

Status: accepted

## Context

auditeur must run on Node, Bun, Deno and Cloudflare Workers. A dependency on a Node-only API
would quietly break the other runtimes. Shipping CommonJS as well doubles the build and the
ways it can go wrong.

## Decision

- Packages are published as ES modules only, with `.d.ts` types. There is no CommonJS build.
- Core uses Web-standard APIs only (Web Crypto, `TextEncoder` and so on), plus
  `AsyncLocalStorage` from `node:async_hooks`, which every supported runtime provides
  (Cloudflare Workers with the `nodejs_compat` flag).
- Core uses a well-made package instead of its own code when the package does the job as well
  (owner's decision, 2026-12-09): it must run on every supported runtime, ship ES modules and
  have few or no dependencies. Code whose exact output the hash chain depends on, such as
  `canonicalize.ts`, stays our own. The packages today:
  - `valibot`, for the schemas of the catalog events and core's inputs.
  - `aws4fetch` (pinned exactly, as it rarely releases), for the AWS Signature Version 4 of the
    S3 and R2 anchors and the S3 destination.
  - `@standard-schema/spec`, which holds only TypeScript types (its JavaScript is empty): core's
    published types refer to it.
  - `commander`, which parses the `auditeur` command line. Only the command line loads it:
    importing core never does.
- An integration subpath, such as
  `auditeur/integrations/better-auth`, imports the library it plugs into, which is an optional
  peer dependency: only apps that import that subpath load it.

## Consequences

- CommonJS apps must use `import()` or a bundler.
- CI runs core's tests on Node 22, 24 and 26, Bun, Deno and Workers, so a Node-only API fails
  CI on the change that adds it.
- Core's TypeScript setup has no Node types, and lint refuses `node:` imports other than
  `node:async_hooks`.
- Two parts of core are Node-only on purpose: the `auditeur` command line, and `fileAnchor`,
  which writes to a local file. They load `node:` modules with dynamic `import()` at the point
  of use, so importing core elsewhere never touches them. Each import carries a lint exception
  that says why, and `src/_types/` declares only the Node APIs they use.
