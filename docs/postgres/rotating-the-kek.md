# Rotating the KEK

The KEK (key-encryption key) wraps every data key in `auditeur_keys`. Rotate it when it may have
leaked, when someone who knew it leaves, or on a schedule. A rotation wraps each data key again
under the new KEK. The data keys themselves do not change, so no entry is touched, and every
entry still verifies.

Each key row records the id of the KEK that wrapped it, in `kek_id`. Give each KEK its own id:
the first one is `kek_1` unless you set `keys.kekId`.

## Steps

1. **Teach every instance the new KEK.** Generate it with `generateKek()`, store it in your
   secret store, and deploy with it in `readWith`. The current KEK does not change yet:

   ```ts
   keys: {
     kek: process.env.AUDITEUR_KEK!,
     kekId: 'kek_1',
     readWith: [{ kek: process.env.AUDITEUR_KEK_NEXT!, kekId: 'kek_2' }],
   },
   ```

2. **Switch to it.** Once every instance runs step 1, deploy with the new KEK as `kek` and the old
   one in `readWith`. New keys are now wrapped with the new KEK, and old keys still unwrap:

   ```ts
   keys: {
     kek: process.env.AUDITEUR_KEK!, // the new KEK
     kekId: 'kek_2',
     readWith: [{ kek: process.env.AUDITEUR_PREVIOUS_KEK!, kekId: 'kek_1' }],
   },
   ```

3. **Rewrap the old keys.** Once every instance runs step 2:

   ```bash
   AUDITEUR_KEK=… AUDITEUR_KEK_ID=kek_2 AUDITEUR_PREVIOUS_KEK=… AUDITEUR_PREVIOUS_KEK_ID=kek_1 \
     npx auditeur rewrap-keys --by ops:jane
   ```

   Or from code, `await audit.rewrapKeys()`.

4. **Drop the old KEK.** Deploy with `readWith` removed, then delete the old KEK from your secret
   store.

Step 1 matters when more than one instance runs, as in a rolling deploy. Without it, an instance
still on the old KEK meets a key that a new instance wrapped with the new one, and cannot read it.
With one instance, you can go straight to step 2.

## What the rewrap does

- It goes through `auditeur_keys` in batches of 500 (`--batch` or `batchSize` to change it). It
  only updates `kek_id` and `wrapped` of live keys, and never an entry.
- A key is rewrapped only if it is still what the rewrap read. A key destroyed by an erasure
  meanwhile stays destroyed.
- It is safe to stop and run again: it only finds keys not yet under the new KEK.
- Each batch writes an `audit_log.keys_rewrapped` entry in each tenant whose keys it rewrapped,
  with `{ kekId, count }`. `--by` names who ran it.
- A key under a KEK the instance was not given stops it with an `AuditConfigError` that names
  that KEK's id.

It needs the database rights of `auditeur_eraser` ([roles](roles.md)).

## Backups

A backup taken before the rotation has its keys wrapped with the old KEK. To restore one, put the
old KEK in `readWith` and run the rewrap again. Keep the old KEK for as long as you keep those
backups, or accept that they can no longer be decrypted. If you rotate because the old KEK leaked,
the old backups are as exposed as the KEK was: [crypto-shredding](backups.md) still applies to
them.
