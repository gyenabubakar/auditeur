# Split storage

By default the log lives in the app's database, and each entry is written in the app's own
transaction: it exists only if the change it describes was committed. That is the setup to
use.

Split storage is for when the log must live in another database, such as one run by a security
team or in another region. The app's database then holds only an outbox:

```ts
import { postgresAdapter } from '@auditeur/postgres';
import { auditeur } from 'auditeur';

const audit = auditeur({
  database: postgresAdapter(appDb), // the outbox, written in the app's transaction
  storage: { remote: postgresAdapter(logDb) }, // where entries are sealed, read and verified
  events,
  keys: { kek },
});

const forwarder = audit.startForwarder(); // or audit.forward() from a scheduled job
```

Each entry is written to the outbox in the app's transaction, so it still commits or rolls back
with the change. `forward()` copies outbox entries to the remote database and then deletes them
from the outbox. A copy cut short is copied again, and the remote keeps one. Entries keep the
time they were first recorded.

## What it costs

- **A delay.** An entry reaches the log only when the forwarder copies it, and is sealed after
  that. Queries, verification and streams do not see it until then.
- **Another worker.** Nothing is copied while no forwarder runs. On serverless, call
  `forward()` before `seal()` in the same scheduled job (see [Running the workers](workers.md)).
- **Idempotency keys work later.** A repeated `idempotencyKey` is dropped when it is copied, so
  the log keeps one entry. The second call still gets an entry back, but a new one, not the
  first: the first lives in the other database.
- **Coalescing counts rolled-back writes.** The counts live in the remote database, outside the
  app's transaction, so a summary can count a write that rolled back.
- **No inline sealing.** Entries are sealed in the remote database, so `sealing: 'inline'` is
  refused.

Use it only when the log must be apart from the app's data. If the reason is "a compromised app
must not be able to rewrite the log", roles, signed checkpoints and anchors already cover that
within one database.
