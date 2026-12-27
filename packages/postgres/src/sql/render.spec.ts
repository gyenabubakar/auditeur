import { describe, expect, it } from 'vitest';
import type { Queries } from 'auditeur/sql';
import { namesFor } from './names.ts';
import delivery from './queries/delivery.sql?raw';
import health from './queries/health.sql?raw';
import integrity from './queries/integrity.sql?raw';
import keys from './queries/keys.sql?raw';
import lifecycle from './queries/lifecycle.sql?raw';
import migrate from './queries/migrate.sql?raw';
import read from './queries/read.sql?raw';
import seal from './queries/seal.sql?raw';
import write from './queries/write.sql?raw';
import { MIGRATE, QUERIES } from './query-files.ts';
import type { Names } from './names.ts';

/** Values a query takes from its caller, beyond table names and fragments. */
const CALLER_VALUES = {
  wanted: '$9',
  schema: 'audit',
  where: '',
  order: 'e.id',
  fresh: '',
  erased: '',
  subject: '$1',
};

const FILES: [string, string, Queries<Names>][] = [
  ['delivery.sql', delivery, QUERIES.delivery],
  ['health.sql', health, QUERIES.health],
  ['integrity.sql', integrity, QUERIES.integrity],
  ['keys.sql', keys, QUERIES.keys],
  ['lifecycle.sql', lifecycle, QUERIES.lifecycle],
  ['migrate.sql', migrate, MIGRATE],
  ['read.sql', read, QUERIES.read],
  ['seal.sql', seal, QUERIES.seal],
  ['write.sql', write, QUERIES.write],
];

describe('queries', () => {
  it.each(FILES)('renders every query of %s', (_file, text, renderQuery) => {
    const names = [...text.matchAll(/^-- name: (\w+)/gm)].map((match) => match[1]!);

    expect(names.length).toBeGreaterThan(0);

    for (const name of names) {
      const sql = renderQuery(namesFor('audit'), name, CALLER_VALUES);

      expect(sql).not.toMatch(/\{\{|\}\}/);
      expect(sql).not.toMatch(/^\s*--/m);
    }
  });
});
