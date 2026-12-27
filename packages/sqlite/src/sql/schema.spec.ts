import { INSERT_ONLY, statements, TABLES, tablesOf } from 'auditeur/sql';
import { describe, expect, it } from 'vitest';
import { COLUMNS, MIGRATIONS, triggersOf } from './schema.ts';

const [init] = MIGRATIONS;

function created(sql: string, pattern: RegExp): string[] {
  return statements(sql).flatMap((statement) => pattern.exec(statement)?.[1] ?? []);
}

const TABLE = /^create table if not exists (\w+)/m;
const TRIGGER = /^create trigger if not exists (\w+)/m;
const INDEXED = /^create (?:unique )?index if not exists \w+ on (\w+)/m;

describe('the SQLite migrations', () => {
  it('creates every table and trigger the health check looks for', () => {
    const triggers = created(init!.sql(), TRIGGER);

    expect(created(init!.sql(), TABLE).sort()).toEqual(Object.values(TABLES).sort());
    expect(triggers).toEqual(expect.arrayContaining(INSERT_ONLY.flatMap(triggersOf)));
    expect(new Set(triggers).size).toBe(triggers.length);
    expect(Object.keys(COLUMNS).sort()).toEqual(Object.keys(TABLES).sort());
  });

  it.each(['app', 'log'] as const)('creates only the tables of the %s database', (storage) => {
    const sql = init!.sql({ storage });
    const own = tablesOf(storage).map((key): string => TABLES[key]);

    expect(created(sql, TABLE).sort()).toEqual([...own].sort());
    expect(created(sql, INDEXED).filter((table) => !own.includes(table))).toEqual([]);
    expect(sql).toContain(`('storage', '${storage}')`);
    expect(statements(sql).at(-1)).toContain('schema_version');
  });
});
