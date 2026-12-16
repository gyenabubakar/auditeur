import { randomUUID } from 'node:crypto';
import { drizzle } from 'drizzle-orm/postgres';
import pg from 'pg';
import { drizzleDriver } from '~/drizzle/drizzle-adapter.ts';
import { migrate } from '~/migrate.ts';
import { pgDriver } from '~/pg/pg-adapter.ts';
import type { PostgresAdapterOptions } from '~/adapter/postgres-adapter.ts';
import type { PostgresDriver } from '~/executor.ts';
import type { SchemaOptions } from '~/sql/schema.ts';

export interface Database {
  /** Such as `pg18`. */
  name: string;
  url: string;
}

/**
 * The servers to test against, from `AUDITEUR_PG_URLS`: `name=url` pairs, comma-separated.
 * `pnpm test:pg` sets it for the servers of `compose.yaml`. Without it the Postgres tests are
 * skipped, unless `AUDITEUR_PG_REQUIRED=1`, which the CI jobs for Postgres set.
 */
export const DATABASES: Database[] = (process.env.AUDITEUR_PG_URLS ?? '')
  .split(',')
  .filter((pair) => pair.trim() !== '')
  .map((pair) => {
    const at = pair.indexOf('=');

    return { name: pair.slice(0, at).trim(), url: pair.slice(at + 1).trim() };
  });

if (DATABASES.length === 0 && process.env.AUDITEUR_PG_REQUIRED === '1') {
  throw new Error('AUDITEUR_PG_REQUIRED is set, but AUDITEUR_PG_URLS names no server');
}

export type Binding = 'pg' | 'drizzle';

/** `schema`: tables in a named Postgres schema. `search_path`: unqualified names. */
export type Placement = 'schema' | 'search_path';

export interface Scratch {
  schema: string;
  /** The adapter's options for this placement. */
  options: PostgresAdapterOptions;
  driver: PostgresDriver<unknown>;
  transaction: Connected['transaction'];
  /** A plain pg pool on the same server, with the scratch schema first in the search path. */
  admin: pg.Pool;
  close(): Promise<void>;
}

export interface ScratchOptions extends SchemaOptions {
  binding: Binding;
  placement: Placement;
  /** Apply Auditeur's migrations. Defaults to `true`. */
  migrate?: boolean;
  /** Connect as this role, as `-c role=...` does. */
  role?: string;
  /** The most connections the app's pool opens. Defaults to 10. */
  poolSize?: number;
}

/** A fresh Postgres schema with Auditeur's tables, and a driver on it. Dropped by `close()`. */
export async function scratch(database: Database, options: ScratchOptions): Promise<Scratch> {
  const schema = `t_${randomUUID().replaceAll('-', '').slice(0, 16)}`;
  const searchPath = `-c search_path=${schema},public`;
  const admin = new pg.Pool({ connectionString: database.url, max: 2, options: searchPath });

  await admin.query(`create schema ${schema}`);

  if (options.migrate !== false) {
    await migrate(pgDriver(admin) as PostgresDriver<unknown>, {
      schema,
      partition: options.partition ?? null,
      storage: options.storage ?? null,
    });
  }

  const connection = [
    options.placement === 'search_path' ? searchPath : '',
    options.role === undefined ? '' : `-c role=${options.role}`,
  ]
    .filter((part) => part !== '')
    .join(' ');
  const { driver, transaction, end } = connect(database, options.binding, {
    options: connection,
    size: options.poolSize ?? 10,
  });

  return {
    schema,
    options: options.placement === 'schema' ? { schema } : {},
    driver,
    transaction,
    admin,
    async close() {
      await end();
      await admin.query(`drop schema ${schema} cascade`);
      await admin.end();
    },
  };
}

interface Connected {
  driver: PostgresDriver<unknown>;
  /** A transaction of the app's own kind: a pg client, or a Drizzle `tx`. */
  transaction<T>(fn: (tx: unknown) => Promise<T>): Promise<T>;
  end(): Promise<void>;
}

interface PoolSetup {
  /** The `options` of the connection string: `-c` settings. */
  options: string;
  size: number;
}

function connect(database: Database, binding: Binding, setup: PoolSetup): Connected {
  const { options, size } = setup;

  if (binding === 'pg') {
    const pool = new pg.Pool({
      connectionString: database.url,
      max: size,
      ...(options === '' ? {} : { options }),
    });

    return {
      driver: pgDriver(pool) as PostgresDriver<unknown>,
      async transaction(fn) {
        const client = await pool.connect();

        try {
          await client.query('begin');

          const result = await fn(client);

          await client.query('commit');

          return result;
        } catch (error) {
          await client.query('rollback');

          throw error;
        } finally {
          client.release();
        }
      },
      end: () => pool.end(),
    };
  }

  const db = drizzle({
    connection: { url: database.url, max: size, ...(options === '' ? {} : { options }) },
  });

  return {
    driver: drizzleDriver(db) as PostgresDriver<unknown>,
    transaction: (fn) => db.transaction((tx) => fn(tx)),
    end: () => db.$client.end(),
  };
}
