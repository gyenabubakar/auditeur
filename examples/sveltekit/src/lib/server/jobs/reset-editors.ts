// A nightly job that writes no audit entry, on purpose: it is the kind of new code path that
// Auditeur's dev check catches. `pnpm check:unaudited` runs it with the check on. The fix is to
// log an event with `tx` in the same transaction, as members.ts does.
import { eq } from 'drizzle-orm';
import { members } from '#lib/server/db/schema.ts';
import type { db as appDb } from '#lib/server/db/db.ts';

/** Every editor goes back to viewer. Returns how many were reset. */
export function resetEditors(db: typeof appDb): Promise<number> {
  return db.transaction(async (tx) => {
    const reset = await tx
      .update(members)
      .set({ role: 'viewer' })
      .where(eq(members.role, 'editor'))
      .returning({ id: members.id });

    return reset.length;
  });
}
