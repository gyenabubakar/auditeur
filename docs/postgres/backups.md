# Backups and crypto-shredding

Personal data in an entry is encrypted with a key of its own person. Erasing a person destroys
their key: the entries stay, whole and verifiable, but their personal data can no longer be read.
No entry is ever updated. This is crypto-shredding.

It only works if the destroyed key is gone everywhere. A backup taken before the erasure still
has the key, and restoring it brings the personal data back.

So:

- **Keep `auditeur_keys` on a shorter backup retention than `auditeur_events`.** An erasure is
  then complete once the last backup that holds the key expires. Say so in your privacy notice.
- **Or keep keys outside the database**, in a KMS, so a database backup never holds them.
- **Never log or export unwrapped keys.** Keys are stored wrapped with the KEK, which lives in
  your secret store, not in the database. A backup without the KEK cannot decrypt anything.

## The key cache

Each instance keeps unwrapped keys in memory for reading, for 60 seconds by default:

```ts
import { drizzleAdapter } from '@auditeur/postgres/drizzle';

drizzleAdapter(db, { keyStore: { cacheTtlMs: 60_000 } });
```

After a key is destroyed, another instance can still read with it for up to that long. Writes
always read their keys from the database, so a destroyed key is never used to write.
