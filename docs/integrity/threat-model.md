# Threat model

What each layer of Auditeur stops, and what it does not. The short version: the log is
**tamper-evident**, not tamper-proof. Nothing stops someone with enough access from changing
rows. Auditeur makes such a change show up in `verify()`, and how far that holds depends on
which layers you run.

## The layers

1. **Insert-only triggers and least-rights roles.** The app's role cannot update, delete or
   truncate entries, seals or checkpoints.
2. **The hash chain.** Each tenant's entries are linked by hashes. Changing, removing or
   reordering one breaks every link after it.
3. **Signed checkpoints.** The sealer signs the chain's latest hash with a private key the web
   app never holds.
4. **Anchors.** Each checkpoint is copied somewhere nobody can change it afterwards: S3 Object
   Lock in compliance mode, an R2 bucket lock, or a server your customer runs.
5. **Bundles.** An auditor checks an exported range on their own machine, with your published
   public keys, without your database and without trusting you.

## Who might attack, and what happens

| Who                                                               | Can they change history unnoticed?                                                                                                                                                                                                                                                        |
| ----------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A bug, or a developer running a bad query                         | No. The triggers refuse the change (layer 1).                                                                                                                                                                                                                                             |
| Someone who took over the web app (its database role)             | No. The role cannot change entries, seals or checkpoints, and the app has no signing key (1, 3).                                                                                                                                                                                          |
| Someone with database owner rights, who edits rows                | No. `verify()` reports the broken chain, or the column that no longer matches its body (2).                                                                                                                                                                                               |
| Someone with database owner rights, who rewrites the whole chain  | Only if there is no anchor. Signing alone is not enough: they can delete the signed checkpoints too, and the sealer then signs the rewritten chain. Until it does, `verify()` reports `checkpoint_overdue`. With an anchor, the new checkpoints disagree with the copies sent out (3, 4). |
| Someone with database owner rights **and** the signing key        | Only if there is no anchor. With an anchor, the new checkpoints disagree with the copies already sent out (4).                                                                                                                                                                            |
| Someone who also controls every anchor                            | Yes. An anchor helps only while it is outside their control: use a store with compliance-mode locks, or a server your customer runs.                                                                                                                                                      |
| Someone who deletes the newest entries before the next checkpoint | Partly. Seals cut off a signed chain show as `chain_truncated`. Entries newer than the last checkpoint and not yet anchored can be removed without a trace: that window is the checkpoint policy (default 5 minutes).                                                                     |
| Someone with the signing key and the purger role, who purges      | They can delete any sealed entry, but not quietly: each purge leaves a signed record, which `verify()` counts in `purged`; through `audit.purge()` it also writes an `audit_log.purged` entry, sealed and anchored like any other. Keep the key and the role with the retention job only. |
| You, the operator, showing an auditor a doctored copy             | No, if the auditor uses your published public keys and the anchors. A bundle checked with the keys inside it only shows it agrees with itself, and the verifier says so.                                                                                                                  |

## What Auditeur cannot prove

- **That everything was logged.** A code path that changes data and never calls `log()` leaves
  no trace. Completeness depends on your code.
- **That an entry was true when it was written.** The log proves entries were not changed after
  they were written. An app that writes a false entry gets a correctly signed false entry.
- **That nothing happened between commit and seal.** An entry is tamper-evident once it is
  sealed, and signed once a checkpoint covers it. Keep the sealer running: `health()` shows the
  backlog, and `verify()` reports `unsealed_too_old` and `checkpoint_overdue`.
- **Order of events.** `sequence` proves the order of sealing, not the order things happened.

## Keys

- **The KEK** (the key-encryption key) protects personal data. Whoever holds it and the database
  can read personal data. It does not affect integrity. If it may have leaked,
  [rotate it](../postgres/rotating-the-kek.md).
- **The signing key** protects integrity. Keep it in a secret manager, give it only to the sealer
  and the purge job, and rotate it by adding a new `current` key and keeping the old public key.
- A stolen signing key lets the thief sign rewritten history. Anchors still catch any rewrite of
  history copied out before the theft. Rotate the key once you know.

## Backups

A backup holds a copy of the tables. Restoring an old backup looks, to the database, like a
rollback of history. The anchors still hold the newer checkpoints, so `verify({ anchors: true })`
reports `checkpoint_missing` after such a restore.

This needs an anchor that can list its copies: S3, R2 or a folder. A webhook anchor is only asked
about the checkpoints the database still has, so it does not notice that the newest are gone.
