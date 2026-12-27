# ADR 016: MySQL and SQLite, next to Postgres

Status: accepted. Replaces [ADR 008](./008-postgres-only.md).

## Context

Postgres came first, and ADR 008 kept it alone so that no guarantee was weakened. The
`DatabaseAdapter` interface stayed database-neutral, and the conformance suite now checks every
guarantee, so another database can be held to the same rules.

## Decision

- `@auditeur/mysql` and `@auditeur/sqlite` store the log in MySQL and SQLite. Both pass the
  conformance suite, as `@auditeur/postgres` does.
- What SQL databases share (sealing, keys, holds, purge, streams, the CLI) lives in
  `auditeur/sql`. A package brings its SQL files, its tables and the few steps its database does
  its own way (`SqlDialect`).
- A guarantee a database cannot keep is a capability, not a silent difference. SQLite has
  `singleWriter`: a denial cannot commit while the app's own transaction is open, so it fails
  with an error that says so.
- Drivers whose transactions cannot wait for async code (`better-sqlite3`, `node:sqlite`,
  `bun:sqlite`, D1) are not supported: encryption and hashing are async on every runtime.

## Consequences

- The MySQL tests run in CI against 8.4 and 9. The SQLite tests run with the unit tests.
- Monthly partitions, database roles and the unaudited-change check stay Postgres-only.
- A change to the storage has to be made, and tested, in three packages.
