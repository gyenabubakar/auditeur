# ADR 005: `recordedAt` comes from the database clock

Status: accepted

## Context

App servers' clocks drift apart. If each server stamped its own entries, two entries could be
out of order by seconds, and a server with a wrong clock could backdate entries.

## Decision

The database assigns `recordedAt` at insert time (Postgres `clock_timestamp()`), truncated to
milliseconds. Callers cannot set it. Only external events (webhooks, identity provider
assertions) carry the caller's own time, as `occurredAt`.

## Consequences

- There is one time source per database.
- `recordedAt` is not known when the body is built and hashed, so it is not in the body. The
  seal hash covers it instead.
