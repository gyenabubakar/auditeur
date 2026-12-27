import type { Row, SqlExecutor } from './executor.ts';

/** Turns `$1` parameters into `?`, each value repeated where its number is. */
function positional(sql: string, params: readonly unknown[]): [string, unknown[]] {
  const values: unknown[] = [];
  const text = sql.replaceAll(/\$(\d+)/g, (_match, number: string) => {
    values.push(params[Number(number) - 1] ?? null);

    return '?';
  });

  return [text, values];
}

/**
 * Runs an operation of several statements, for databases where a write cannot be part of a
 * `select`. A line of only `;` separates them. A line of only `;;` also ends the operation, with
 * no rows, when the write before it changed nothing. Returns the rows of the last `select`, or
 * else of the last write: a driver gives one row for a write that changed any.
 */
export async function runScript(
  exec: SqlExecutor,
  script: string,
  params: readonly unknown[],
): Promise<Row[]> {
  const parts = script.split(/^(;;?)$/m);
  let selected: Row[] | null = null;
  let written: Row[] = [];

  for (let i = 0; i < parts.length; i += 2) {
    const sql = parts[i]!.trim();

    if (sql !== '') {
      const rows = await exec.query(...positional(sql, params));

      if (/^(select|with)\b/i.test(sql)) selected = rows;
      else written = rows;
    }

    if (parts[i + 1] === ';;' && written.length === 0) return [];
  }

  return selected ?? written;
}
