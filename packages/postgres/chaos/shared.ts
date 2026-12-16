// Shared by the chaos processes. They run the built package, as an app would.
import { pgAdapter } from '@auditeur/postgres/pg';
import { auditeur, defineEvent } from 'auditeur';
import pg from 'pg';
import type { Auditeur } from 'auditeur';
import type { ClientBase } from 'pg';

export const TENANTS = ['tenant_a', 'tenant_b', 'tenant_c'];

const ItemChanged = defineEvent('item.changed', {
  target: 'item',
  affectedUser: 'optional',
});

const EVENTS = { ItemChanged };

export interface Env {
  url: string;
  schema: string;
  kek: string;
}

export function env(): Env {
  const { CHAOS_URL, CHAOS_SCHEMA, CHAOS_KEK } = process.env;

  if (CHAOS_URL === undefined || CHAOS_SCHEMA === undefined || CHAOS_KEK === undefined) {
    throw new Error('CHAOS_URL, CHAOS_SCHEMA and CHAOS_KEK must be set');
  }

  return { url: CHAOS_URL, schema: CHAOS_SCHEMA, kek: CHAOS_KEK };
}

export interface App {
  pool: pg.Pool;
  audit: Auditeur<ClientBase, typeof EVENTS>;
}

export function app(settings: Env, sealing: 'deferred' | 'inline'): App {
  const pool = new pg.Pool({ connectionString: settings.url, max: 4 });

  // A killed backend surfaces as an error on idle clients; the process keeps going.
  pool.on('error', () => undefined);

  return {
    pool,
    audit: auditeur({
      database: pgAdapter(pool, { schema: settings.schema }),
      events: EVENTS,
      keys: { kek: settings.kek },
      sealing,
    }),
  };
}

export function pick<T>(items: readonly T[]): T {
  return items[Math.floor(Math.random() * items.length)]!;
}
