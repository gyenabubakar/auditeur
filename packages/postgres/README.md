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

- [Setting up Postgres](https://github.com/gyenabubakar/auditeur/blob/main/docs/postgres/setup.md)
- [Drizzle](https://github.com/gyenabubakar/auditeur/blob/main/docs/postgres/drizzle.md)
- [node-postgres](https://github.com/gyenabubakar/auditeur/blob/main/docs/postgres/node-postgres.md)
- [The write path](https://github.com/gyenabubakar/auditeur/blob/main/docs/postgres/write-path.md)
- [Running the sealer](https://github.com/gyenabubakar/auditeur/blob/main/docs/postgres/sealer.md)
- [Hardening with roles](https://github.com/gyenabubakar/auditeur/blob/main/docs/postgres/roles.md)
- [Backups and crypto-shredding](https://github.com/gyenabubakar/auditeur/blob/main/docs/postgres/backups.md)
- [Rotating the KEK](https://github.com/gyenabubakar/auditeur/blob/main/docs/postgres/rotating-the-kek.md)
- [Performance](https://github.com/gyenabubakar/auditeur/blob/main/docs/postgres/performance.md)
- [Erasure and access requests](https://github.com/gyenabubakar/auditeur/blob/main/docs/privacy/requests.md)
- [Legal holds](https://github.com/gyenabubakar/auditeur/blob/main/docs/privacy/holds.md)
- [Retention and purge](https://github.com/gyenabubakar/auditeur/blob/main/docs/privacy/retention.md)

Postgres 15 to 18, through `pg` or Drizzle's own driver (`drizzle-orm/postgres`).
