import { sqlAdapter } from 'auditeur/sql';
import type { SqlAdapter, SqlAdapterOptions, SqlDriver } from 'auditeur/sql';
import { MYSQL } from './mysql-dialect.ts';

export type MysqlAdapterOptions = SqlAdapterOptions;

export type MysqlAdapter<Tx> = SqlAdapter<Tx>;

/**
 * The MySQL adapter, on any driver a binding wraps. Before its first write or seal it checks
 * the tables, and throws `AuditConfigError` listing what is wrong.
 */
export function mysqlAdapter<Tx>(
  driver: SqlDriver<Tx>,
  options: MysqlAdapterOptions = {},
): MysqlAdapter<Tx> {
  return sqlAdapter(driver, MYSQL, options);
}
