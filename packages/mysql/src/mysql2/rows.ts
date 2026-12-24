import type { Row } from 'auditeur/sql';
import type { ResultSetHeader } from 'mysql2/promise';

export type Mysql2Result = Record<string, unknown>[] | ResultSetHeader;

/** The rows as text, or for a write one row if it changed any. */
export function rowsOf(result: Mysql2Result): Row[] {
  if (!Array.isArray(result)) {
    return result.affectedRows > 0 ? [{ affected: String(result.affectedRows) }] : [];
  }

  return result.map((row) =>
    Object.fromEntries(Object.keys(row).map((name) => [name, textOf(row[name])])),
  );
}

function textOf(value: unknown): string | null {
  return value === null || value === undefined ? null : String(value);
}
