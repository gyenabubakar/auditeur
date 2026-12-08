# ADR 015: A purge is signed, and keeps the seals

Status: accepted

## Context

Entries must be deleted once they are past their retention. A plain delete leaves gaps that
look exactly like tampering, and a verifier that tolerates gaps cannot catch tampering at all.

## Decision

- Each purge stores a signed record of the sequences it deletes (spec section 11), in the same
  transaction as the delete. The signing key is the checkpoint key, so only the job that holds
  it can purge.
- Seals are never deleted. The chain stays whole; a deleted entry is a seal without its entry.
- `verify()` accepts a seal without its entry only when a record that verifies lists it.
- The retention tier is a member of the body, so it is hashed, and changing a stored entry's
  tier to purge it early breaks verification.
- In Postgres, only a `security definer` function deletes entries, and only for the
  `auditeur_purger` role. The insert-only trigger lets a delete through only inside it.

## Consequences

- An attacker who deletes rows cannot hide it without the signing key.
- Seals grow forever: about 120 bytes per entry ever written.
- Whoever holds the signing key can purge any sealed entry. Anchors and the
  `audit_log.purged` entries make each purge visible; they do not stop it.
