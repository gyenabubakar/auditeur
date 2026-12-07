// Shows that `Register` types `tx` in `Event.log()` with the app's own transaction type.
// This folder is its own TypeScript project: an augmentation applies to the whole program.
import type { PoolClient } from 'pg';
import { MemberRoleUpdated } from '../src/_test/events.ts';
import { diff } from '../src/diff.ts';
import type { DatabaseAdapter } from '../src/adapter.ts';

declare const database: DatabaseAdapter<PoolClient>;
declare const client: PoolClient;

declare module '../src/events/inputs.ts' {
  interface Register {
    database: typeof database;
  }
}

const input = {
  target: { id: 'mem_1' },
  affectedUser: { id: 'usr_ada' },
  changes: diff({ role: 'viewer' as const }, { role: 'admin' as const }),
};

void MemberRoleUpdated.log({ ...input, tx: client });

// @ts-expect-error a plain object is not a pg PoolClient
void MemberRoleUpdated.log({ ...input, tx: {} });

// @ts-expect-error tx is still required
void MemberRoleUpdated.log(input);
