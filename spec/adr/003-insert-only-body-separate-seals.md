# ADR 003: Insert-only body, separate seal table

Status: accepted

## Context

An entry's place in the hash chain is decided after it commits (see ADR 009). Writing the
seal back into the entry's row would need an `UPDATE` on the events table, which must stay
insert-only.

## Decision

Entry rows are never updated. The sealer writes each seal as a new row in its own table
(`auditeur_seals`), keyed by tenant and sequence.

## Consequences

- The database can refuse every `UPDATE` and `DELETE` on entries, with one exception: the
  retention purge, which writes a signed record of what it removed.
- A fork in the chain is impossible: the key on `(tenant, sequence)` rejects a second seal for
  the same place, and a unique event id rejects sealing one entry twice.
- Reading a sealed entry joins two tables.
