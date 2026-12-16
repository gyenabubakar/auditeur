import { drizzleAdapter } from '@auditeur/postgres/drizzle';
import { auditeur } from 'auditeur';
import { eq } from 'drizzle-orm';
import type { ActorInput, ReadPermission } from 'auditeur';
import { db } from '#lib/server/db/db.ts';
import { members } from '#lib/server/db/schema.ts';
import { dev } from '$app/env';
import {
  AUDITEUR_KEK,
  AUDITEUR_SIGNING_KEY_ID,
  AUDITEUR_SIGNING_PUBLIC_KEY,
} from '$app/env/private';
import { accessPack, AUDITED_TABLES, EVENTS } from './events.ts';

type Role = (typeof members.$inferSelect)['role'];

const database = drizzleAdapter(db);

/**
 * The web app writes and verifies, but never seals or signs: the sealer is a process of its
 * own (the `sealer` service in compose.yaml), the only one with the private signing key.
 */
export const audit = auditeur({
  database,
  events: EVENTS,
  keys: { kek: AUDITEUR_KEK },
  signing: { publicKeys: { [AUDITEUR_SIGNING_KEY_ID]: AUDITEUR_SIGNING_PUBLIC_KEY } },
  // The sealer's policy (see its `--checkpoint-every` in compose.yaml), so verify() checks for overdue checkpoints.
  checkpoints: { every: 1 },
  // How long entries are kept. A purge job deletes what is older; this app never deletes.
  retention: { tiers: { standard: '2y' }, default: 'standard' },
  // Checked at startup: every event the pack names must be registered.
  packs: [accessPack],
  // On the dev server only: warns when a transaction changes members with no audit entry.
  dev: dev && { auditedTables: AUDITED_TABLES },
  authorize: async (request) => readPermissionOf(await roleOf(request.reader?.actor)),
});

/** Admins read everything; editors read with personal data masked; viewers read nothing. */
export function readPermissionOf(role: Role | null): ReadPermission {
  if (role === 'admin') return { allow: true, pii: 'decrypt' };

  if (role === 'editor') return { allow: true, pii: 'mask' };

  return { allow: false };
}

async function roleOf(actor: ActorInput | undefined): Promise<Role | null> {
  if (actor?.type !== 'user') return null;

  const id = 'user' in actor ? actor.user.id : actor.id;
  const [member] = await db.select().from(members).where(eq(members.id, id));

  return member?.role ?? null;
}

// Types `tx` in `Event.log()` as this app's Drizzle transaction.
declare module 'auditeur' {
  interface Register {
    database: typeof database;
  }
}
