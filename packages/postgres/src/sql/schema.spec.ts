import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { getTableConfig } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';
import type { PgTable } from 'drizzle-orm/pg-core';
import { auditeurTables } from '~/drizzle/schema.ts';
import { namesFor, TABLES } from './names.ts';
import { COLUMNS, MIGRATIONS, rolesSql, SCHEMA_VERSION } from './schema.ts';
import type { TableKey } from './names.ts';
import type { Column } from './schema.ts';

interface SchemaSnapshot {
  version: number;
  tables: Record<string, [name: string, type: string, notNull: boolean][]>;
}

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
  checkpoints: 'auditeurCheckpoints',
  receipts: 'auditeurAnchorReceipts',
  holds: 'auditeurHolds',
  purges: 'auditeurPurges',
  erasures: 'auditeurErasures',
  certificates: 'auditeurCertificates',
  purgeSteps: 'auditeurPurgeSteps',
  streams: 'auditeurStreams',
  alertStates: 'auditeurAlertStates',
  coalesce: 'auditeurCoalesce',
  intake: 'auditeurIntake',
};

describe('the schema', () => {
  it('is at the version of its last migration, which records that version', () => {
    const last = MIGRATIONS.at(-1)!;

    expect(last.version).toBe(SCHEMA_VERSION);
    expect(last.extras(namesFor(), {})).toContain(`('schema_version', '${SCHEMA_VERSION}')`);
  });

  it('names every table and role with the auditeur_ prefix', () => {
    const sql = [
      ...MIGRATIONS.flatMap((migration) => [
        migration.tables(namesFor(), { partition: 'monthly' }),
        migration.extras(namesFor(), { partition: 'monthly' }),
      ]),
      rolesSql(namesFor(), { inline: true }),
    ].join('\n');
    const created = [
      ...sql.matchAll(/create (?:table|unique index|index|function|trigger|role) (\w+)/g),
    ];

    expect(created.length).toBeGreaterThan(20);
    expect(created.filter((match) => !match[1]!.startsWith('auditeur_'))).toEqual([]);
  });

  it('qualifies every name with the Postgres schema, when given', () => {
    const sql = MIGRATIONS.map((migration) => migration.tables(namesFor('audit'), {})).join('\n');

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

  it("keeps the example app's triggers migration the same as `auditeur generate --orm drizzle`", () => {
    const drizzle = join(import.meta.dirname, '../../../../examples/sveltekit/drizzle');
    const folder = readdirSync(drizzle).find((name) => name.endsWith('_auditeur-triggers'))!;
    const written = readFileSync(join(drizzle, folder, 'migration.sql'), 'utf8');

    // Run `npx auditeur generate --orm drizzle --out <that migration.sql>` in the example to fix.
    expect(written.trim()).toBe(MIGRATIONS[0]!.extras(namesFor(), {}).trim());
  });

  it('only adds to every earlier schema version: no column dropped, renamed or changed', () => {
    const folder = join(import.meta.dirname, 'history');
    const snapshots = readdirSync(folder).map(
      (file) => JSON.parse(readFileSync(join(folder, file), 'utf8')) as SchemaSnapshot,
    );
    const current = new Map<string, Map<string, Column>>(
      (Object.keys(COLUMNS) as TableKey[]).map((key) => [
        TABLES[key],
        new Map(COLUMNS[key].map((column) => [column.name, column])),
      ]),
    );

    // Each schema version records its columns when it is made.
    expect(snapshots.map((snapshot) => snapshot.version)).toContain(SCHEMA_VERSION);

    for (const snapshot of snapshots) {
      for (const [table, columns] of Object.entries(snapshot.tables)) {
        for (const [name, type, notNull] of columns) {
          expect(current.get(table)?.get(name), `${table}.${name} of v${snapshot.version}`).toEqual(
            {
              name,
              type,
              notNull,
            },
          );
        }
      }
    }
  });

  it('refuses a schema name that would need quoting', () => {
    expect(() => namesFor('Audit')).toThrow(/lowercase/);
    expect(() => namesFor('audit; drop table x')).toThrow(/lowercase/);
  });
});
