import { AuditConfigError } from 'auditeur';
import type { SqlDriver } from 'auditeur/sql';
import type { Connection } from 'auditeur/sql/cli';

/** Connects with the app's `mysql2`, an optional peer dependency. */
export async function connect(url: string): Promise<Connection> {
  const mysql = await import('mysql2/promise').catch(() => null);

  if (mysql === null) throw new AuditConfigError('Install mysql2: the CLI connects with it');

  const { mysql2Driver } = await import('~/mysql2/mysql2-adapter.ts');
  const pool = mysql.createPool({ uri: url, connectionLimit: 2 });

  return { driver: mysql2Driver(pool) as SqlDriver<unknown>, close: () => pool.end() };
}
