# ADR 008: Postgres is the only database

Status: replaced by [ADR 016](./016-mysql-and-sqlite.md)

## Context

Each database has its own transaction, locking and type rules. Supporting several halfway
would weaken the guarantees that make an audit log worth having.

## Decision

Postgres is the only supported database, versions 15, 16, 17 and 18. The `DatabaseAdapter`
interface stays database-neutral, and the in-memory adapter keeps it honest, but no other
database adapter is built.

## Consequences

- The Postgres adapter's tests must run against every supported Postgres version in CI.
- Anything Postgres-specific stays in `@auditeur/postgres` and never leaks into core types.
- Another database could be added later without changing core.
