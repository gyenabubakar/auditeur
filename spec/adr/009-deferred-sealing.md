# ADR 009: Deferred sealing by default; inline is opt-in

Status: accepted

## Context

Linking an entry into its tenant's hash chain needs the tenant's chain head, which means a
per-tenant lock. Taking that lock inside the business transaction makes every write for that
tenant wait in one line.

## Decision

- **Deferred** (default): entries commit unsealed. A sealer, run from a cron job or a
  background loop, assigns sequences and hashes after commit.
- **Inline** (opt-in): the entry is sealed inside the business transaction. It suits small
  apps that cannot run anything outside requests.

## Consequences

- In deferred mode, an entry is not tamper-evident until it is sealed. `audit.health()`
  reports the age of the oldest unsealed entry, so teams can alert on it.
- In inline mode, there is no unsealed window, but one tenant's writes run one at a time.
- `sequence` proves the order of sealing, not the order of commits (spec section 5).
