# ADR 010: No Merkle inclusion proofs

Status: accepted

## Context

A Merkle tree gives short proofs that one entry is in the log. Audits ask for something
else: proof that a range of entries is complete and unchanged.

## Decision

Integrity is a per-tenant hash chain plus signed checkpoints, anchored outside the database.
There are no Merkle inclusion proofs.

## Consequences

- Proving a range means checking the chain over that range against a signed checkpoint.
- There is no second structure to build, store and verify.
- If a need for per-entry proofs appears later, it is met with a new table, not a change to
  the checkpoint table.
