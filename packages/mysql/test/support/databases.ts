import { randomUUID } from 'node:crypto';
import { createPool } from 'mysql2/promise';
import type { SchemaOptions, SqlDriver } from 'auditeur/sql';
import type { Connection, Pool } from 'mysql2/promise';
import { migrate } from '~/migrate.ts';
import { mysql2Driver } from '~/mysql2/mysql2-adapter.ts';

export interface Database {
  /** Such as `mysql84`. */
  name: string;
  url: string;
}

/**
 * The servers to test against, from `AUDITEUR_MYSQL_URLS`: `name=url` pairs, comma-separated.
 * `pnpm test:mysql` sets it for the servers of `compose.yaml`. The tests connect as `root`, with
 * the password in the URL. Without it the MySQL tests are skipped, unless `AUDITEUR_MYSQL_REQUIRED=1`,
 * which the CI jobs for MySQL set.
 */
export const DATABASES: Database[] = (process.env.AUDITEUR_MYSQL_URLS ?? '')
  .split(',')
  .filter((pair) => pair.trim() !== '')
  .map((pair) => {
    const at = pair.indexOf('=');

    return { name: pair.slice(0, at).trim(), url: pair.slice(at + 1).trim() };
  });

if (DATABASES.length === 0 && process.env.AUDITEUR_MYSQL_REQUIRED === '1') {
  throw new Error('AUDITEUR_MYSQL_REQUIRED is set, but AUDITEUR_MYSQL_URLS names no server');
}

export interface Scratch {
  /** The connection string of the scratch database. */
  url: string;
  pool: Pool;
  driver: SqlDriver<Connection>;
  transaction<T>(fn: (tx: Connection) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

export interface ScratchOptions extends SchemaOptions {
  /** Apply Auditeur's migrations. Defaults to `true`. */
  migrate?: boolean;
  /** The most connections the app's pool opens. Defaults to 10. */
  poolSize?: number;
}

/** A fresh MySQL database with Auditeur's tables. Dropped by `close()`. */
export async function scratch(server: Database, options: ScratchOptions = {}): Promise<Scratch> {
  const name = `t_${randomUUID().replaceAll('-', '').slice(0, 16)}`;
  const admin = createPool({ uri: rootUrl(server.url), connectionLimit: 1 });
  const url = new URL(rootUrl(server.url));

  url.pathname = `/${name}`;

  const pool = createPool({ uri: url.href, connectionLimit: options.poolSize ?? 10 });
  const driver = mysql2Driver(pool);

  async function close(): Promise<void> {
    await pool.end();

    try {
      await admin.query(`drop database if exists ${name}`);
    } finally {
      await admin.end();
    }
  }

  try {
    await admin.query(`create database ${name}`);

    if (options.migrate !== false) {
      await migrate(driver as SqlDriver<unknown>, { storage: options.storage ?? null });
    }
  } catch (error) {
    await close().catch(() => undefined);

    throw error;
  }

  return {
    url: url.href,
    pool,
    driver,
    async transaction(fn) {
      const connection = await pool.getConnection();

      try {
        await connection.beginTransaction();

        const result = await fn(connection);

        await connection.commit();

        return result;
      } catch (error) {
        await connection.rollback();

        throw error;
      } finally {
        connection.release();
      }
    },
    close,
  };
}

/** The test servers' root user has the password of the test user. */
function rootUrl(url: string): string {
  const root = new URL(url);

  root.username = 'root';

  return root.href;
}
