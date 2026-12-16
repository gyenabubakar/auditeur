# Entry format, version 1

Status: **final**. Entries that are already stored must always verify and decrypt, so a
change that would break them needs a new format version (`"format": 2`) that readers support
alongside this one, forever. The test vectors in [`vectors/`](./vectors/) do not change.

This is the contract for what auditeur stores and hashes. Anyone can build a verifier from it
and the test vectors in [`vectors/`](./vectors/), without reading auditeur's code.

The key words MUST, MUST NOT, SHOULD and MAY are used as in RFC 2119.

## 1. Overview

- Each audit entry is stored as one **body**: a canonical JSON text (section 3).
- The body is the source of truth. Database columns used for search are copies of body
  fields, and verification checks that they match.
- Personal data in the body is encrypted, so destroying a key makes it unreadable without
  changing a single hashed byte (section 4).
- The database assigns `recordedAt`. A separate sealer then assigns each entry a
  `sequence` and links it into a **hash chain**, one chain per tenant (section 5).

## 2. The logical entry

This is the entry as readers see it, after decryption. Field types are TypeScript.

```ts
type AuditEntry = {
  id: string; // ULID, section 6.1
  tenantId: string;
  action: string; // "category.operation", past tense, section 7
  eventVersion: number;
  source: 'internal' | 'external';

  actor: Actor;
  target: TargetSnapshot | null;
  affectedUser: UserSnapshot | null;

  outcome: 'allowed' | 'denied';
  denialReason: string | null;

  changes: Changes | null;
  metadata: Record<string, Json>;
  origin: Origin | null;

  requestId: string | null;
  callId: string | null; // the agent tool call during which the entry was written
  causedBy: string | null; // id of the entry that triggered this one
  batchId: string | null;
  idempotencyKey: string | null;
  tier: string | null; // the retention tier, section 11; null for the default tier

  occurredAt: string; // equals recordedAt unless source is 'external'
  recordedAt: string; // assigned by the database clock, never by the caller

  seal: Seal | null; // null until the entry is sealed
};

type Actor =
  | { type: 'user'; user: UserSnapshot }
  | { type: 'api_key'; key: ApiKeySnapshot; issuedBy: UserSnapshot }
  | { type: 'system'; name: string }
  | {
      type: 'agent';
      id: string | null; // stable: the connection, OAuth client or API key
      name: string;
      verified: boolean; // the name is proven, not only claimed
      onBehalfOf: UserSnapshot | null;
    }
  | { type: 'impersonation'; operator: UserSnapshot; subject: UserSnapshot }
  | { type: 'anonymous' }; // for example, a failed login with an unknown username

type UserSnapshot = { id: string; email: string | null; name: string | null };
type ApiKeySnapshot = { id: string; name: string | null; prefix: string | null };
type TargetSnapshot = { type: string; id: string; name: string | null };

type Changes = {
  fields: string[]; // the fields that changed, sorted
  before: Record<string, Json> | null; // null: the target did not exist
  after: Record<string, Json> | null; // null: the target no longer exists
};

type Origin = { ip: string | null; userAgent: string | null; country: string | null };

type Seal = { sequence: number; prevHash: string | null; hash: string; sealedAt: string };

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
```

- `outcome` is `'denied'` exactly when `denialReason` is not null.
- `changes.fields` lists every top-level key whose value differs between `before` and
  `after`, sorted by UTF-16 code units. Setting a field to the value it already had is not a
  change.
- `changes` is a diff, not a copy of the record. When `before` and `after` are both objects,
  each holds exactly the keys in `fields`. When one side is `null`, `fields` lists every key of
  the other side.
- `country` is an ISO 3166-1 alpha-2 code in upper case.

## 3. The stored body

### 3.1 Encoding

- The body is the object described in 3.2, serialized with the **JSON
  Canonicalization Scheme** ([RFC 8785](https://www.rfc-editor.org/rfc/rfc8785)) and encoded
  as UTF-8.
- It is stored as raw bytes (Postgres `bytea`), never as `json` or `jsonb`: those reorder
  keys and rewrite numbers, which would change the hash.
- `bodyHash` is `SHA-256(body bytes)`.

### 3.2 Fields

The body is a JSON object with exactly these members:

- `format`: the number `1`.
- `id`, `tenantId`, `action`, `eventVersion`, `source`, `actor`, `target`, `affectedUser`,
  `outcome`, `denialReason`, `changes`, `metadata`, `origin`, `requestId`, `callId`, `causedBy`,
  `batchId`, `idempotencyKey` and `tier`: as in section 2, with the privacy envelopes of
  section 4.
- `occurredAt`: the caller's time when `source` is `'external'`, else `null`.

- `recordedAt` and `seal` are **not** in the body. The database assigns `recordedAt` at
  insert and the sealer assigns the seal, both after the body is hashed. The seal hash covers
  `recordedAt` (section 5).
- For an internal entry, a reader sets `occurredAt` to `recordedAt`. A stored `occurred_at`
  column, if there is one, is null for internal entries.
- **Every member is always present.** A missing value is written as `null` (or `{}` for
  `metadata`), never left out, so one entry has exactly one encoding. The same holds inside
  the snapshot objects of section 2.
- A reader MUST refuse a body whose `format` it does not know, and MUST NOT guess.

### 3.3 Values

- Numbers MUST be finite. Integers MUST be in the safe range, `-(2^53 - 1)` to `2^53 - 1`.
  A larger integer MUST be written as a string.
- Strings MUST be valid Unicode: no lone surrogates (RFC 8785 requires I-JSON).
- Times are RFC 3339 in UTC with exactly three fractional digits:
  `2026-01-31T09:15:00.000Z`.
- In caller data (`metadata`, `changes.before`, `changes.after`), a writer MUST remove an
  object member whose value is `undefined` before building the body, as `JSON.stringify`
  does, and MUST reject `undefined` inside an array. Any other value that is not JSON, such as
  a `Date` or a function, MUST be rejected, never converted.
- An object key in caller data MUST NOT start with `$`. Keys that start with `$` are reserved
  for the envelopes in section 4, so a reader can always tell an envelope from data.
- `metadata` holds the output of the event's metadata schema. `changes.before` and
  `changes.after` hold only fields the event's changes schema declares: a field the schema
  does not declare, such as a whole database row's other columns, is never stored. A writer
  that cannot tell which fields a schema declares MUST reject a side that leaves some out.

## 4. Privacy envelopes

A value that must not be stored as plain text is replaced, at its place in the body, by an
object with a single `$`-prefixed key.

These values are always encrypted, under the key of the person they belong to:

- the `email` and `name` of every user snapshot: in `actor` (`user`, `issuedBy`, `onBehalfOf`,
  `operator`, `subject`) and in `affectedUser`;
- `origin.ip` and `origin.userAgent`, under the key of the person behind the actor (the user,
  the key's issuer, the person an agent acts for, or the operator). When there is no such
  person (a `system` or `anonymous` actor), they are encrypted under the entry's own key;
- `target.name` when the event declares that its target is a person; the target's id is then
  that person's id.

Fields the event marks with `pii(subject)` are encrypted under the subject's key, and fields
marked `sensitive()` under the entry's own key. Fields marked `secret()` are masked (4.2).

### 4.1 Encrypted values

```json
{ "$enc": { "v": 1, "alg": "A256GCM", "kid": "…", "iv": "…", "ct": "…" } }
```

- `alg` is `A256GCM`: AES-256 in GCM mode with a 96-bit IV and a 128-bit tag.
- `kid` names the data key in the tenant's key store.
- `iv` is the 12-byte IV, and `ct` is the ciphertext with the 16-byte tag appended (the
  output of Web Crypto's `encrypt`). Both are base64url without padding.
- The plaintext is the UTF-8 bytes of the JCS serialization of the original JSON value, so any
  JSON value can be encrypted, not only strings.
- The additional authenticated data is the UTF-8 bytes of
  `JCS({ "tenantId": …, "eventId": …, "path": …, "kid": … })`, where `path` is the
  member's location in the body as a JSON Pointer (RFC 6901), such as `/metadata/note`. A
  ciphertext copied to another entry or another field fails to decrypt.
- Each encryption MUST use a fresh random IV.
- A `null` value is stored as `null`, not encrypted: there is nothing to hide.
- The body hash covers the envelope, ciphertext included. Destroying the key makes the value
  unreadable and changes no hashed byte.
- A plain decode shows a value whose key was destroyed as `null`. This is how an erased person's
  `email` and `name` become `null`, while their `id` stays.
- `query()` and `export()` show a value the reader may not see as `{ "$redacted": "pii" }`,
  `{ "$redacted": "sensitive" }` or, when its key was destroyed, `{ "$redacted": "erased" }`.
  `$redacted` exists only in what is read. It is never stored.

### 4.2 Masked secrets

```json
{ "$secret": { "v": 1, "mask": "fingerprint", "value": "a1b2c3d4" } }
```

A secret is masked before the body is built, so its plain value never reaches storage.
`changes.fields` is computed from the plain values first, so a secret that changed is listed
even when its mask hides the difference (with `drop`, both sides look the same).

`value` depends on `mask`:

- `drop`: `null`. Shown as `[secret]`.
- `fingerprint`: the first 8 lowercase hex characters of HMAC-SHA-256, keyed with the
  tenant's `secret-hmac` key, over the UTF-8 JCS of the value. It shows that the value changed
  without revealing it.
- `custom`: the string the event's own mask function returned.

## 5. The hash chain

```
sealHash = SHA-256( UTF-8( JCS({
  "format": 1,
  "tenantId": …,
  "sequence": …,
  "eventId": …,
  "recordedAt": …,
  "bodyHash": …,
  "prevHash": …
}) ) )
```

- `sequence` starts at 1 in each tenant and increases by exactly 1. A missing number is a
  gap, and a gap is evidence that an entry was removed.
- `prevHash` is the `sealHash` of `sequence - 1` in the same tenant, and `null` for
  sequence 1 only.
- `bodyHash` and `prevHash` are written as 64 lowercase hex characters, `recordedAt` as in
  section 3.3, and `sequence` as a JSON number.
- There is one chain per tenant. A global chain would make every write in the system wait in
  one line.
- `sequence` proves the **order of sealing** and that nothing is missing. It does not prove
  the order things happened in: a transaction that started first but committed later gets a
  later sequence. `occurredAt` and `recordedAt` carry time.
- Hashes are lowercase hex in the logical entry and raw 32-byte values in storage.

## 6. Identifiers and time

### 6.1 Entry ids

`id` is a [ULID](https://github.com/ulid/spec) in its canonical form: 26 upper-case Crockford
base32 characters. It is generated by the writer and only breaks ties between entries with the
same `recordedAt`. Ordering is proved by `sequence`, not by the id. A writer SHOULD generate ids
monotonically within one millisecond (the ULID spec's monotonic mode), so entries written in the
same millisecond list in the order they were written.

### 6.2 `recordedAt`

`recordedAt` comes from the **database clock** at insert time (Postgres `clock_timestamp()`),
so there is one time source per database, not one per app server. It is truncated to
milliseconds when it is assigned, so the stored value and the hashed value are the same. In
Postgres, the column default is `date_trunc('milliseconds', clock_timestamp())`.

## 7. Actions

- `action` MUST match `^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$`, and SHOULD be in the past tense,
  such as `member.role_updated`.
- These actions are reserved for entries auditeur writes itself:
  - `audit_log.*`: reads, exports, holds and purges of the log, and rewraps of its keys
  - `data.erased` and `data.redacted`: erasures and redactions. Other `data.*` actions, such as
    `data.exported`, are the app's own.
- Each change to what the log keeps writes one entry, in the same transaction as the change:
  - `audit_log.hold_placed` (`metadata`: `holdId`, `subjectId`, `filter`, and `reason`
    encrypted with the entry's own key) and `audit_log.hold_released` (`holdId`).
  - `data.erased`: `affectedUser` is `{ id, email: null, name: null }`, never the erased
    values; `metadata.requestRef` is the caller's reference.
  - `data.redacted`: `target` is `{ type: 'audit_entry', id }`; `metadata.reason` is encrypted
    with the entry's own key.
  - `audit_log.purged` (`purgeId`, `tier`, `before`, `count`), and
    `audit_log.subject_exported` (`affectedUser` as in `data.erased`; `count`, `complete`).
- A KEK rotation writes `audit_log.keys_rewrapped` (`kekId`, `count`) in each tenant whose keys
  a batch rewrapped, after that batch commits. The keys may be in another store than the
  entries, so it is not in the same transaction: a failure between the two leaves keys
  rewrapped with no entry. Rewrapping changes no entry and no value a reader sees.
- Each read of the log writes one entry, as the reader, in the tenant read:
  - `audit_log.viewed`, for `query()`, with `metadata` `{ filter, order, count }`. One entry per
    reader, filter, order and 10 minutes: its `idempotencyKey` is made from those four.
  - `audit_log.exported`, for `export()` and bundle exports, with `metadata`
    `{ filter, format, count, complete }`. A bundle has `format` `bundle` and `filter` `''`.
    It is written also when the export stops early or fails; `complete` says which.
  - `filter` is the filter as text. Each email in it is written as `email:` and the first 16
    lowercase hex characters of HMAC-SHA-256, keyed with the tenant's `index` key, over the
    UTF-8 of the email trimmed, in NFC and lowercased.

## 8. Test vectors

[`vectors/seal-v1.json`](./vectors/seal-v1.json) holds a short chain for two tenants. Each
vector gives:

- `body`: the canonical body text, and `bodyHash`, its SHA-256
- `seal`: the inputs of section 5, and `sealInput`, their exact JCS text
- `sealHash`: the expected result

The vector bodies are short examples, not complete entries: the seal hash treats the body as
bytes. A verifier is correct when it reproduces every `bodyHash`, `sealInput` and `sealHash`,
and when each `prevHash` equals the previous `sealHash` in the same tenant.

[`vectors/entry-v1.json`](./vectors/entry-v1.json) holds one complete body, with encrypted
values under subject keys and an entry key, masked secrets, and a non-ASCII key. It gives:

- `keys`: every data key it uses, as raw base64url bytes
- `body` and `bodyHash`
- `secrets`: the plain value behind each fingerprint, so the fingerprint can be recomputed
- `decoded`: the logical entry, without `recordedAt`, `occurredAt` and `seal`, which are not in
  the body

A reader is correct when the body is canonical, its hash matches, every `$enc` value decrypts
(with the additional data of section 4.1) to the value at the same place in `decoded`, and every
fingerprint recomputes.

[`vectors/checkpoint-v1.json`](./vectors/checkpoint-v1.json) holds one signed checkpoint
(section 9) with its key, the exact payload text and the signature. Ed25519 is deterministic,
so a signer is correct when it reproduces the signature byte for byte.
[`vectors/purge-v1.json`](./vectors/purge-v1.json) (section 11) and
[`vectors/erasure-v1.json`](./vectors/erasure-v1.json) (section 12) do the same for a purge
record and an erasure certificate, with the same key.

## 9. Checkpoints

A checkpoint states that a tenant's chain had `headHash` at `sequence`. Through the hash chain
it covers every entry from sequence 1 to `sequence`.

```
payload   = UTF-8( JCS({
  "kind": "auditeur.checkpoint",
  "v": 1,
  "tenantId": …,
  "sequence": …,
  "headHash": …,
  "createdAt": …,
  "keyId": …
}) )
signature = Ed25519(privateKey, payload)
```

- `headHash` is the seal hash at `sequence` (section 5), in lowercase hex. `createdAt` is the
  database clock when the checkpoint was made, written as in section 3.3.
- `kind` and `v` keep a checkpoint signature from being reused for anything else signed with
  the same key.
- `signature` is the 64-byte Ed25519 signature in base64url without padding.
- `keyId` names the key, so keys can rotate: old checkpoints keep verifying with their old
  public key. Public keys are published as a JWKS of OKP / Ed25519 keys (RFC 8037), with the
  key id as `kid`.
- A checkpoint is made when the head has moved past the last one, and either a set number of
  entries were added or the oldest of them has waited a set time (defaults: 1000 entries, 5
  minutes). Checkpoints are kept forever, like seals.
- An **anchor** keeps a copy of every checkpoint outside the database. Copies are sent oldest
  first, so an anchor's copies are a prefix of the database's checkpoints. A checkpoint is
  verified by its signature, by matching the chain at its sequence, and by matching each
  anchor's copy.

## 10. Bundles

A bundle is a range of one tenant's chain, as NDJSON (one JSON value per line), that anyone can
check without database access. Lines come in this order:

1. A header: `{ "type": "auditeur.bundle", "v": 1, "tenantId", "from", "to", "createdAt" }`.
2. `{ "type": "key", "jwk" }` for each key that signed a checkpoint in the bundle.
3. `{ "type": "checkpoint", …the fields of section 9 }` for each checkpoint from `from` to
   `to`, then `{ "type": "purge", …the fields of section 11 }` for each purge record that lists
   a sequence from `from` to `to`. Keys come for the purge records' signers too.
4. `{ "type": "link", "sequence", "eventId", "prevHash", "hash", "sealedAt", "entry" }` for each
   sequence from `from` to `to`. `entry` is `{ "recordedAt", "bodyHash", "body" }`, with the
   stored body bytes in base64url, or `null` when the entry is gone.

`to` is extended to the next checkpoint, so the last link is signed. Bodies are the stored bytes:
`pii` and `sensitive` values stay encrypted, everything else is readable.

A verifier recomputes every body hash and seal hash, checks every `prevHash` against the link
before it (the first link's `prevHash` cannot be checked, and is covered by the hash it feeds
into), checks each checkpoint's signature and that it matches the link at its sequence, and
reports the range as proven only when a checkpoint signs the link at `to`. The verifier should
use public keys it trusts, such as the publisher's JWKS, not the keys inside the bundle. A link
whose `entry` is `null` is a problem unless a purge record that verifies lists its sequence.

## 11. Purge records

Entries are deleted only past their retention, and each deletion is listed in a signed record.
The seals of deleted entries stay, so the chain stays whole.

```
payload   = UTF-8( JCS({
  "kind": "auditeur.purge",
  "v": 1,
  "tenantId": …,
  "purgeId": …,
  "tier": …,
  "before": …,
  "ranges": [[first, last], …],
  "count": …,
  "createdAt": …,
  "keyId": …
}) )
signature = Ed25519(privateKey, payload)
```

- `ranges` are the sequences deleted, as inclusive runs in ascending order; `count` is how
  many sequences they hold. `before` is the cutoff: the entries happened before it. `before`
  and `createdAt` are written as in section 3.3.
- The record MUST be committed before or with the deletion of any entry it lists, so a deleted
  entry is never without its record.
- A verifier MUST accept a seal without its entry only when a purge record of the same tenant,
  whose signature verifies with a trusted key, lists the seal's sequence. A record of another
  tenant excuses nothing.
- An entry's retention tier is its body's `tier`, or the default tier when `tier` is `null`.
  The tier is hashed with the body, so it cannot be changed to purge an entry early.

## 12. Erasure certificates

When an erasure's `data.erased` entry is sealed, the holder of the signing key signs:

```
payload   = JCS({
  "kind": "auditeur.erasure",
  "v": 1,
  "tenantId": …,
  "subjectId": …,
  "requestRef": … | null,
  "eventId": …,       // the data.erased entry
  "sequence": …,      // its sequence in the chain
  "kidsDestroyed": [ … ],
  "entriesAffected": …,
  "erasedAt": …,
  "keyId": …
})
signature = Ed25519(privateKey, UTF-8(payload))
```

The certificate is the payload text and the signature (base64url, no padding). Anyone with the
public key can check it, and check that the chain at `sequence` holds `eventId`.

## 13. Differences from auditlog.dev

The entry is based on the event model at [auditlog.dev](https://auditlog.dev). Every field it
defines is here. These are the places where this format differs, and why:

- **Names.** Fields are camelCase, `workspace_id` is `tenantId`, and the actor's snapshot is
  named for what it holds (`user`, `key`) instead of `snapshot`.
- **`origin` and `requestId` can be `null`.** A scheduled job or a system actor has no network
  origin and no request.
- **An `anonymous` actor is added**, for denials with no known user, such as a failed login
  for an unknown username. Without it, the actor would be `null`, the gap the tagged union
  exists to close.
- **Masked secrets keep how they were masked.** Instead of a fixed text like
  `[redacted:write-time]`, a secret is stored as a `$secret` envelope (section 4.2), which can
  carry a fingerprint that shows a value changed without revealing it.
- **Erasure destroys keys instead of nulling columns.** auditlog.dev mentions this as an
  option. It needs no `UPDATE`, and the hash chain still verifies after an erasure.
- **`sequence` is part of the seal, not the body**, because it is assigned after commit
  (section 5).
- **Fields are added** for what auditlog.dev leaves out: `eventVersion`, `source`,
  `causedBy`, `batchId`, `idempotencyKey`, `format` and the seal.
