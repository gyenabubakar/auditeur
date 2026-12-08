import { drizzleAdapter } from '@auditeur/postgres/drizzle';
import { auditeur } from 'auditeur';
import { db } from '#lib/server/db/db.ts';
import { dev } from '$app/env';
import {
  AUDITEUR_KEK,
  AUDITEUR_SIGNING_KEY_ID,
  AUDITEUR_SIGNING_PUBLIC_KEY,
} from '$app/env/private';
import { accessPack, AUDITED_TABLES, EVENTS } from './events.ts';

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
  // How long entries are kept. A purge job deletes what is older; this app never deletes.
  retention: { tiers: { standard: '2y' }, default: 'standard' },
  // Checked at startup: every event the pack names must be registered.
  packs: [accessPack],
  // On the dev server only: warns when a transaction changes members with no audit entry.
  dev: dev && { auditedTables: AUDITED_TABLES },
});

// Types `tx` in `Event.log()` as this app's Drizzle transaction.
declare module 'auditeur' {
  interface Register {
    database: typeof database;
  }
}
