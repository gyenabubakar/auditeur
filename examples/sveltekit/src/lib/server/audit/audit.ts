import { drizzleAdapter } from '@auditeur/postgres/drizzle';
import { auditeur } from 'auditeur';
import { db } from '#lib/server/db/db.ts';
import { AUDITEUR_KEK } from '$app/env/private';
import { EVENTS } from './events.ts';

const database = drizzleAdapter(db);

export const audit = auditeur({ database, events: EVENTS, keys: { kek: AUDITEUR_KEK } });

// Types `tx` in `Event.log()` as this app's Drizzle transaction.
declare module 'auditeur' {
  interface Register {
    database: typeof database;
  }
}
