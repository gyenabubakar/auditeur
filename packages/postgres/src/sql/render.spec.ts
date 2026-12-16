import { describe, expect, it } from 'vitest';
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
import {
  DELIVERY,
  HEALTH,
  INTEGRITY,
  KEYS,
  LIFECYCLE,
  MIGRATE,
  READ,
  SEAL,
  WRITE,
} from './query-files.ts';
import { queries, render } from './render.ts';
import type { Queries } from './render.ts';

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

const FILES: [string, string, Queries][] = [
  ['delivery.sql', delivery, DELIVERY],
  ['health.sql', health, HEALTH],
  ['integrity.sql', integrity, INTEGRITY],
  ['keys.sql', keys, KEYS],
  ['lifecycle.sql', lifecycle, LIFECYCLE],
  ['migrate.sql', migrate, MIGRATE],
  ['read.sql', read, READ],
  ['seal.sql', seal, SEAL],
  ['write.sql', write, WRITE],
];

describe('render', () => {
  it('fills placeholders, and throws on one with no value', () => {
    expect(render('select {{a}} from {{b}}', { a: '1', b: 't' })).toBe('select 1 from t');
    expect(() => render('select {{missing}}', {})).toThrow(/missing/);
  });
});

describe('queries', () => {
  const book = queries(`-- intro
-- name: base
select * from {{events}} {{tail}}

-- name: tail
where id = $1

-- name: broken
select {{nothing}}
`);

  it('fills table names and fragments, and lets the caller replace a fragment', () => {
    expect(book(namesFor('audit'), 'base')).toBe(
      'select * from audit.auditeur_events where id = $1',
    );
    expect(book(namesFor(), 'base', { tail: '' })).toBe('select * from auditeur_events ');
  });

  it('throws on an unknown query or placeholder', () => {
    expect(() => book(namesFor(), 'missing')).toThrow(/No query named missing/);
    expect(() => book(namesFor(), 'broken')).toThrow(/nothing/);
  });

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
