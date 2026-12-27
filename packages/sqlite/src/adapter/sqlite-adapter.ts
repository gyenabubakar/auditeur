import { sqlAdapter } from 'auditeur/sql';
import type { SqlAdapter, SqlAdapterOptions, SqlDriver } from 'auditeur/sql';
import { SQLITE } from './sqlite-dialect.ts';

export type SqliteAdapterOptions = SqlAdapterOptions;

export type SqliteAdapter<Tx> = SqlAdapter<Tx>;

/**
 * The SQLite adapter, on any driver a binding wraps. Before its first write or seal it checks
 * the tables, and throws `AuditConfigError` listing what is wrong.
 */
export function sqliteAdapter<Tx>(
  driver: SqlDriver<Tx>,
  options: SqliteAdapterOptions = {},
): SqliteAdapter<Tx> {
  return sqlAdapter(driver, SQLITE, options);
}
