# @auditeur/sqlite

SQLite and libSQL (Turso) storage for [auditeur](https://github.com/gyenabubakar/auditeur): the tables, the write
path inside your transaction, the sealer that builds each tenant's hash chain, the key store for encrypted personal
data, and the database commands of the `auditeur` CLI (which the `auditeur` package runs).

```bash
npm install auditeur @auditeur/sqlite @libsql/client
```

```ts
import { libsqlAdapter, waitingClient } from '@auditeur/sqlite/libsql';
import { createClient } from '@libsql/client';
import { auditeur } from 'auditeur';
import { MemberRoleUpdated } from 'auditeur/events/members';

// On a database file, its transaction(), batch() and execute() wait for each other. migrate() and
// executeMultiple() do not. Use this client for your own queries too.
const client = waitingClient(createClient({ url: 'file:./app.db' }));

export const audit = auditeur({
  database: libsqlAdapter(client),
  events: { MemberRoleUpdated },
  keys: { kek: process.env.AUDITEUR_KEK! },
});
```

Pass the transaction of `client.transaction('write')` as `tx`. With Drizzle on libSQL, use `drizzleAdapter(db)` from
`@auditeur/sqlite/drizzle`.

- [Setting up SQLite](https://auditeur.gyen.dev/docs/sqlite/)
- [How it works](https://auditeur.gyen.dev/docs/getting-started/how-it-works/)

SQLite lets one transaction write at a time: call `audit.deny.Event()` after yours ends. Tested on SQLite files.
`better-sqlite3`, `node:sqlite`, `bun:sqlite` and Cloudflare D1 are not supported.
