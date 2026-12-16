# ADR 004: Personal data is encrypted at write; erasure destroys keys

Status: accepted

## Context

People can ask to have their personal data erased. Entries are insert-only and hashed, so
erasure cannot edit them. The storage format also cannot change after release without
breaking the hashes of entries already stored.

## Decision

Personal data is encrypted when the entry is written, from the first release. Each person has
their own data key. Erasing a person destroys their key ("crypto-shredding"). The hashes
cover the ciphertext, so destroying a key changes no hashed byte.

## Consequences

- Erasure never needs an `UPDATE`, and the chain still verifies after it.
- Every write may create or fetch a data key, inside the same transaction.
- Search on encrypted values needs separate keyed indexes, such as an HMAC of the email.
- The envelope format is part of the stored entry format (spec section 4).
