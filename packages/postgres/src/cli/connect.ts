import { AuditConfigError } from 'auditeur';
import type { PostgresDriver } from '~/executor.ts';

export interface Connection {
  driver: PostgresDriver<unknown>;
  close(): Promise<void>;
}

/**
 * Connects with whichever driver the app has installed: `pg`, or Drizzle's own driver.
 * Both are optional peer dependencies, so neither is imported until it is needed.
 */
export async function connect(url: string): Promise<Connection> {
  const pg = await import('pg').catch(() => null);

  if (pg !== null) {
    const { pgDriver } = await import('~/pg/pg-adapter.ts');
    const pool = new pg.default.Pool({ connectionString: url, max: 2 });

    // An idle connection that drops is replaced on the next query; unheard, its error ends the process.
    pool.on('error', () => undefined);

    return { driver: pgDriver(pool) as PostgresDriver<unknown>, close: () => pool.end() };
  }

  const postgres = await import('drizzle-orm/postgres').catch(() => null);

  if (postgres !== null) {
    const { drizzleDriver } = await import('~/drizzle/drizzle-adapter.ts');
    const db = postgres.drizzle({ connection: { url, max: 2 } });

    return {
      driver: drizzleDriver(db) as PostgresDriver<unknown>,
      close: () => db.$client.end(),
    };
  }

  throw new AuditConfigError('Install pg or drizzle-orm: the CLI connects with one of them');
}
