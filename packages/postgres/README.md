# @auditeur/postgres

Postgres storage for [auditeur](https://github.com/gyenabubakar/auditeur): the tables, the
write path inside your transaction, the sealer that builds each tenant's hash chain, the key
store for encrypted personal data, and the database commands of the `auditeur` CLI (which
the `auditeur` package runs).

```bash
npm install auditeur @auditeur/postgres
```

```ts
import { drizzleAdapter } from '@auditeur/postgres/drizzle';
import { auditeur } from 'auditeur';
import { MemberRoleUpdated } from 'auditeur/events/members';
import { eq } from 'drizzle-orm';

export const audit = auditeur({
  database: drizzleAdapter(db),
  events: { MemberRoleUpdated },
  keys: { kek: process.env.AUDITEUR_KEK! },
});

await db.transaction(async (tx) => {
  await tx.update(members).set({ role: 'admin' }).where(eq(members.id, id));
  await audit.log.MemberRoleUpdated({
    tx,
    target: { id },
    affectedUser: { id },
    changes: { before: { role: 'viewer' }, after: { role: 'admin' } },
  });
});
```

- [Setting up Postgres](https://auditeur.gyen.dev/docs/getting-started/setup/)
- [Drizzle](https://auditeur.gyen.dev/docs/postgres/drizzle/)
- [node-postgres](https://auditeur.gyen.dev/docs/postgres/node-postgres/)
- [The write path](https://auditeur.gyen.dev/docs/postgres/write-path/)
- [Running the sealer](https://auditeur.gyen.dev/docs/production/sealer/)
- [Hardening with roles](https://auditeur.gyen.dev/docs/postgres/roles/)
- [Backups and crypto-shredding](https://auditeur.gyen.dev/docs/production/backups/)
- [Rotating the KEK](https://auditeur.gyen.dev/docs/production/rotating-the-kek/)
- [Performance](https://auditeur.gyen.dev/docs/postgres/performance/)
- [Erasure and access requests](https://auditeur.gyen.dev/docs/privacy/requests/)
- [Legal holds](https://auditeur.gyen.dev/docs/privacy/holds/)
- [Retention and purge](https://auditeur.gyen.dev/docs/privacy/retention/)

Postgres 15 to 18, through `pg` or Drizzle's own driver (`drizzle-orm/postgres`).
