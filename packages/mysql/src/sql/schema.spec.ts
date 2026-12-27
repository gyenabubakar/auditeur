import { INSERT_ONLY, statements, TABLES, tablesOf } from 'auditeur/sql';
import { describe, expect, it } from 'vitest';
import { COLUMNS, MIGRATIONS, triggersOf } from './schema.ts';

const [init] = MIGRATIONS;

function created(sql: string, kind: 'table' | 'trigger'): string[] {
  const names = kind === 'table' ? /^create table if not exists (\w+)/m : /^create trigger (\w+)/m;

  return statements(sql).flatMap((statement) => names.exec(statement)?.[1] ?? []);
}

describe('the MySQL migrations', () => {
  it('creates every table and trigger the health check looks for', () => {
    const tables = created(init!.sql(), 'table');
    const triggers = created(init!.sql(), 'trigger');

    expect(tables).toEqual(expect.arrayContaining(Object.values(TABLES)));
    expect(triggers).toEqual(expect.arrayContaining(INSERT_ONLY.flatMap(triggersOf)));
    expect(new Set(triggers).size).toBe(triggers.length);
  });

  it('knows the columns of every table', () => {
    expect(Object.keys(COLUMNS).sort()).toEqual(Object.keys(TABLES).sort());
  });

  it.each(['app', 'log'] as const)('creates only the tables of the %s database', (storage) => {
    const sql = init!.sql({ storage });
    const known = new Set<string>(Object.values(TABLES));

    expect(
      created(sql, 'table')
        .filter((name) => known.has(name))
        .sort(),
    ).toEqual(
      tablesOf(storage)
        .map((key) => TABLES[key])
        .sort(),
    );
    expect(sql).toContain(`('storage', '${storage}')`);
    expect(statements(sql).at(-1)).toContain('schema_version');
  });

  it('refuses a storage side it does not know', () => {
    expect(() => init!.sql({ storage: 'both' as never })).toThrow(/storage must be app or log/);
  });
});
