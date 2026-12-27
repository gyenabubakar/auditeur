import { describe, expect, it } from 'vitest';
import { queries, render, statements } from './render.ts';

describe('render', () => {
  it('fills placeholders, and throws on one with no value', () => {
    expect(render('select {{a}} from {{b}}', { a: '1', b: 't' })).toBe('select 1 from t');
    expect(() => render('select {{missing}}', {})).toThrow(/missing/);
  });
});

describe('statements', () => {
  it('splits at the breakpoints, and leaves out parts with only comments', () => {
    expect(
      statements('select 1\n--> statement-breakpoint\n-- a comment\n--> statement-breakpoint\n2'),
    ).toEqual(['select 1', '2']);
  });
});

describe('queries', () => {
  const names = { events: 'audit.auditeur_events' };
  const book = queries(
    `-- intro
-- name: base
select * from {{events}} {{tail}}

-- name: tail
where id = $1

-- name: broken
select {{nothing}}
`,
    (n: typeof names) => n,
  );

  it('fills table names and fragments, and lets the caller replace a fragment', () => {
    expect(book(names, 'base')).toBe('select * from audit.auditeur_events where id = $1');
    expect(book(names, 'base', { tail: '' })).toBe('select * from audit.auditeur_events ');
  });

  it('throws on an unknown query or placeholder', () => {
    expect(() => book(names, 'missing')).toThrow(/No query named missing/);
    expect(() => book(names, 'broken')).toThrow(/nothing/);
  });
});
