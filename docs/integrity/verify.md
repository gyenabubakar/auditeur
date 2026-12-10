# Verifying the log

## `verify()`

```ts
const report = await audit.verify({ tenantId: 'acme', anchors: true });
// { ok, tenantId, from, to, checked, purged, checkpoints, problems, truncated, notes }
```

It reads the tenant's chain page by page, never all of it at once, and checks:

1. Every stored body against its body hash.
2. Every seal hash, recomputed from its fields.
3. Every link: each seal's `prevHash` is the hash before it, with no sequence missing.
4. That the search columns (such as `actor_id`) say what the body says.
5. Every checkpoint's signature, and that it matches the chain at its sequence.
6. With `anchors: true`, every checkpoint against each anchor's copy.
7. That no entry has waited unsealed for over an hour (`maxUnsealedMs` to change it).
8. That every entry that is gone was deleted by a [purge](../privacy/retention.md): a signed
   purge record lists it. `purged` counts those.

`from` and `to` check part of the chain. Read `notes` as well as `ok`: they say what could not be
checked, such as signatures with no public key given, or an anchor that cannot be read back.

The problems it reports:

| Kind                           | Means                                                   |
| ------------------------------ | ------------------------------------------------------- |
| `body_mismatch`                | A body was changed, or names another entry              |
| `hash_mismatch`                | A seal's hash is not what its fields hash to            |
| `chain_broken`                 | A seal does not link to the one before it               |
| `sequence_gap`                 | Seals are missing                                       |
| `event_missing`                | A seal's entry is gone, and no purge record lists it    |
| `purge_signature_invalid`      | A purge record was changed, or signed by another key    |
| `purge_unknown_key`            | A purge record names a key you did not give             |
| `duplicate_entry`              | A sealed entry is stored twice: one copy was added      |
| `projection_mismatch`          | A search column was changed on its own                  |
| `head_mismatch`                | The tenant's head does not match its newest seal        |
| `checkpoint_mismatch`          | The chain was rewritten under a signed checkpoint       |
| `chain_truncated`              | Seals were cut off the end of a signed chain            |
| `checkpoint_signature_invalid` | A checkpoint was changed, or signed by another key      |
| `checkpoint_unknown_key`       | A checkpoint names a key you did not give               |
| `checkpoint_overdue`           | The newest entries stayed unsigned for too long         |
| `anchor_disagrees`             | An anchor's copy differs from the database's checkpoint |
| `anchor_missing`               | An anchor lacks a copy older than one it has            |
| `checkpoint_missing`           | An anchor holds a signed checkpoint the database lost   |
| `unsealed_too_old`             | An entry is still unsealed: the sealer is not running   |

From the command line, with the public keys in a JWKS file (anchors are checked from code only):

```bash
npx auditeur verify --tenant acme --keys audit-keys.json
```

## Bundles: proof for someone who does not trust you

```ts
for await (const line of audit.exportBundle({ tenantId: 'acme', from: 1, to: 5000 })) {
  file.write(line);
}
```

A bundle is NDJSON: the entries as stored, their seals, the checkpoints that cover them, and the
public keys that signed those. The range is extended to the next checkpoint, so its end is
signed. `exportBundle({ tenantId, eventId })` exports the smallest range that proves one entry.

Only `pii()` and `sensitive()` values stay encrypted in a bundle: the rest of each entry is
readable. So an export is a read of the log: `authorize` is asked with operation `export`, a
context of another tenant is refused, and it is logged as `audit_log.exported` with format
`bundle`.

An auditor checks it with no database and no trust in you:

```bash
npx auditeur verify --bundle acme.ndjson --keys audit-keys.json
```

Or in code, on any runtime: `import { verifyBundle } from 'auditeur/verify'`. The format is in
the spec (`spec/entry-v1.md`, section 10), so anyone can write their own verifier.

Pass the keys you got from the publisher (`--keys`, or `publicKeys` in code). Without them, the
verifier still checks every hash and link with the keys in the bundle, but anyone can make a
bundle that agrees with its own keys: the report has `trusted: false` and `ok: false`, and the
command exits with 1.
