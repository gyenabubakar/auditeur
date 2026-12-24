# @auditeur/mysql

MySQL storage for [auditeur](https://github.com/gyenabubakar/auditeur): the tables, the write path inside your
transaction, the sealer that builds each tenant's hash chain, the key store for encrypted personal data, and the
database commands of the `auditeur` CLI (which the `auditeur` package runs).

```bash
npm install auditeur @auditeur/mysql mysql2
```

```ts
import { mysql2Adapter } from '@auditeur/mysql/mysql2';
import { auditeur } from 'auditeur';
import { MemberRoleUpdated } from 'auditeur/events/members';
import { createPool } from 'mysql2/promise';

const pool = createPool({ uri: process.env.DATABASE_URL! });

export const audit = auditeur({
  database: mysql2Adapter(pool),
  events: { MemberRoleUpdated },
  keys: { kek: process.env.AUDITEUR_KEK! },
});
```

Pass the connection of your transaction as `tx`. With Drizzle on mysql2, use `drizzleAdapter(db)` from
`@auditeur/mysql/drizzle`.

- [Setting up MySQL](https://auditeur.gyen.dev/docs/mysql/)
- [How it works](https://auditeur.gyen.dev/docs/getting-started/how-it-works/)

Tested on MySQL 8.4 and 9; needs 8.0.19 or later. MariaDB is not supported.
