// Shows that an instance types `tx` with a transaction of Drizzle's own Postgres driver
// (`drizzle-orm/postgres`), and that `pg` and Drizzle transactions are not mixed up. Needs no
// augmentation, so it shares this project.
import type { PostgresDatabase } from 'drizzle-orm/postgres';
import type { PoolClient } from 'pg';
import { MemberRoleUpdated } from '../src/_test/events.ts';
import { auditeur } from '../src/auditeur.ts';
import { diff } from '../src/diff.ts';
import type { DatabaseAdapter } from '../src/adapter.ts';

// The transaction type carries the app's relations, so a binding takes it from the app's db.
type TxOf<Db extends PostgresDatabase> = Parameters<Parameters<Db['transaction']>[0]>[0];

declare const drizzle: PostgresDatabase;
declare const drizzleAdapter: DatabaseAdapter<TxOf<typeof drizzle>>;
declare const client: PoolClient;

const audit = auditeur({
  database: drizzleAdapter,
  events: [MemberRoleUpdated],
  keys: { kek: '' },
});
const input = {
  target: { id: 'mem_1' },
  affectedUser: { id: 'usr_ada' },
  changes: diff({ role: 'viewer' as const }, { role: 'admin' as const }),
};

void drizzle.transaction(async (tx) => {
  await audit.log(MemberRoleUpdated, { ...input, tx });
});

// @ts-expect-error a pg client is not a Drizzle transaction
void audit.log(MemberRoleUpdated, { ...input, tx: client });
