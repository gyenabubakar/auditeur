# @auditeur/postgres

Postgres storage for [auditeur](https://github.com/gyenabubakar/auditeur): the tables, the
write path inside your transaction, the sealer that builds each tenant's hash chain, the key
store for encrypted personal data, and the database commands of the `auditeur` CLI (which
the `auditeur` package runs).

In development, not usable yet.

```ts
import { drizzleAdapter } from '@auditeur/postgres/drizzle';
import { auditeur } from 'auditeur';
import { eq } from 'drizzle-orm';

export const audit = auditeur({
  database: drizzleAdapter(db),
  events: [MemberRoleChanged],
  keys: { kek: process.env.AUDITEUR_KEK! },
});

await db.transaction(async (tx) => {
  await tx.update(members).set({ role: 'admin' }).where(eq(members.id, id));
  await MemberRoleChanged.log({ tx, target: { id }, changes: { before, after } });
});
```

- [Setting up Postgres](https://auditeur.dev/docs/getting-started/setup/)
- [Drizzle](https://auditeur.dev/docs/postgres/drizzle/)
- [node-postgres](https://auditeur.dev/docs/postgres/node-postgres/)
- [The write path](https://auditeur.dev/docs/postgres/write-path/)
- [Running the sealer](https://auditeur.dev/docs/postgres/sealer/)
- [Hardening with roles](https://auditeur.dev/docs/postgres/roles/)
- [Backups and crypto-shredding](https://auditeur.dev/docs/postgres/backups/)
- [Rotating the KEK](https://auditeur.dev/docs/postgres/rotating-the-kek/)
- [Performance](https://auditeur.dev/docs/postgres/performance/)
- [Erasure and access requests](https://auditeur.dev/docs/privacy/requests/)
- [Legal holds](https://auditeur.dev/docs/privacy/holds/)
- [Retention and purge](https://auditeur.dev/docs/privacy/retention/)

Postgres 15 to 18, through `pg` or Drizzle's own driver (`drizzle-orm/postgres`).
