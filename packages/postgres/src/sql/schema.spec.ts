import { getTableConfig } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';
import type { PgTable } from 'drizzle-orm/pg-core';
import { auditeurTables } from '~/drizzle/schema.ts';
import { namesFor, TABLES } from './names.ts';
import { COLUMNS, MIGRATIONS, render, rolesSql, SCHEMA_VERSION } from './schema.ts';
import type { TableKey } from './names.ts';

const DRIZZLE_TABLE: Record<TableKey, keyof ReturnType<typeof auditeurTables>> = {
  events: 'auditeurEvents',
  pending: 'auditeurPending',
  seals: 'auditeurSeals',
  heads: 'auditeurChainHeads',
  keys: 'auditeurKeys',
  subjects: 'auditeurSubjects',
  subjectRefs: 'auditeurSubjectRefs',
  idempotency: 'auditeurIdempotency',
  meta: 'auditeurMeta',
};

describe('the schema', () => {
  it('is at the version of its last migration, which records that version', () => {
    const last = MIGRATIONS.at(-1)!;

    expect(last.version).toBe(SCHEMA_VERSION);
    expect(last.extras(namesFor(), {})).toContain(`('schema_version', '${SCHEMA_VERSION}')`);
  });

  it('names every table and role with the auditeur_ prefix', () => {
    const sql = [
      MIGRATIONS[0]!.tables(namesFor(), { partition: 'monthly' }),
      MIGRATIONS[0]!.extras(namesFor(), { partition: 'monthly' }),
      rolesSql(namesFor(), { inline: true }),
    ].join('\n');
    const created = [
      ...sql.matchAll(/create (?:table|unique index|index|function|trigger|role) (\w+)/g),
    ];

    expect(created.length).toBeGreaterThan(20);
    expect(created.filter((match) => !match[1]!.startsWith('auditeur_'))).toEqual([]);
  });

  it('qualifies every name with the Postgres schema, when given', () => {
    const sql = MIGRATIONS[0]!.tables(namesFor('audit'), {});

    expect(sql.match(/create table (\S+)/g)).toEqual(
      Object.values(TABLES).map((table) => `create table audit.${table}`),
    );
  });

  it('has the same columns in the Drizzle tables as in the list the adapter checks', () => {
    const tables = auditeurTables();

    for (const [key, columns] of Object.entries(COLUMNS) as [TableKey, typeof COLUMNS.events][]) {
      const config = getTableConfig(tables[DRIZZLE_TABLE[key]] as PgTable);

      expect(config.name).toBe(TABLES[key]);
      expect(config.columns.map((column) => [column.name, column.notNull])).toEqual(
        columns.map((column) => [column.name, column.notNull]),
      );
    }
  });

  it('refuses a schema name that would need quoting', () => {
    expect(() => namesFor('Audit')).toThrow(/lowercase/);
    expect(() => namesFor('audit; drop table x')).toThrow(/lowercase/);
  });

  it('throws on a placeholder with no value', () => {
    expect(render('select {{a}} from {{b}}', { a: '1', b: 't' })).toBe('select 1 from t');
    expect(() => render('select {{missing}}', {})).toThrow(/missing/);
  });
});
