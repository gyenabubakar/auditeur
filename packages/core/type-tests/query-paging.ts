// Shows that a cursor loop over `query()` needs no type annotation on the page.
import { MemberRoleUpdated } from '~/_test/events.ts';
import { auditeur } from '~/auditeur.ts';
import type { DatabaseAdapter } from '~/adapter.ts';

declare const database: DatabaseAdapter<null>;

const audit = auditeur({ database, events: { MemberRoleUpdated }, keys: { kek: '' } });

export async function countRefused(): Promise<number> {
  let cursor: string | null = null;
  let refused = 0;

  do {
    const page = await audit.query({ filter: 'outcome:denied', limit: 500, cursor });

    refused += page.entries.length;
    cursor = page.nextCursor;
  } while (cursor !== null);

  return refused;
}
