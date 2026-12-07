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
- Core has no runtime dependencies. Its one dependency, `@standard-schema/spec`, holds only
  TypeScript types (its JavaScript is empty); it is a dependency because core's published types
  refer to it.

## Consequences

- CommonJS apps must use `import()` or a bundler.
- CI runs core's tests on Node 22, 24 and 26, Bun, Deno and Workers, so a Node-only API fails
  CI on the change that adds it.
- Core's TypeScript setup has no Node types, and lint refuses `node:` imports other than
  `node:async_hooks`.
