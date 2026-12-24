import { describe, expect, it } from 'vitest';
import { namesFor } from '~/sql/names.ts';
import { QUERIES } from '~/sql/query-files.ts';
import { statementsOf } from './statements.ts';

function changes(sql: string): string[] {
  return statementsOf(sql).flatMap((statement) =>
    statement.changes.map((change) => `${change.verb} ${change.table}`),
  );
}

describe('statementsOf', () => {
  it('finds the table of each change, with or without schema and quotes', () => {
    expect(changes('INSERT INTO members (id) VALUES ($1)')).toEqual(['insert members']);
    expect(changes('update app.Members set role = $1')).toEqual(['update members']);
    expect(changes('delete from only "app"."ApiKeys" where id = $1')).toEqual(['delete ApiKeys']);
    expect(changes('update "we""ird" set a = 1')).toEqual(['update we"ird']);
    expect(
      changes('merge into members m using x on true when matched then update set a = 1'),
    ).toEqual(['merge members']);

    expect(changes('truncate table members, only app."ApiKeys" restart identity')).toEqual([
      'truncate members',
      'truncate ApiKeys',
    ]);
  });

  it('finds changes inside a with, and reads upserts and locks right', () => {
    expect(
      changes(
        'with gone as (delete from members returning id) insert into notes select id from gone',
      ),
    ).toEqual(['insert notes', 'delete members']);
    expect(
      changes('insert into members (id) values ($1) on conflict (id) do update set role = $2'),
    ).toEqual(['insert members']);
    expect(changes('select * from members for update')).toEqual([]);
    expect(changes('select * from members for no key update of members')).toEqual([]);
  });

  it('ignores strings, dollar quotes and comments', () => {
    expect(
      changes(
        "select 'update members set a = 1', E'it\\'s; delete from members', $tag$insert into members$tag$ -- update members\n/* delete from /* nested */ members */",
      ),
    ).toEqual([]);
  });

  it('reads transaction control and savepoints, one per statement', () => {
    expect(
      statementsOf(
        'BEGIN; savepoint "S1"; rollback to savepoint "S1"; release s1; rollback; commit; end; start transaction; abort',
      ).map((statement) => [statement.control, statement.savepoint]),
    ).toEqual([
      ['begin', null],
      ['savepoint', 'S1'],
      ['rollback_to', 'S1'],
      [null, null],
      ['rollback', null],
      ['commit', null],
      ['commit', null],
      ['begin', null],
      ['rollback', null],
    ]);
    expect(statementsOf('commit prepared $1')[0]!.control).toBeNull();
  });

  it("sees Auditeur's own writes of entries and of the outbox", () => {
    const n = namesFor('audit');

    expect(changes(QUERIES.write(n, 'insert', { fresh: '', erased: '' }))).toContain(
      'insert auditeur_events',
    );
    expect(changes(QUERIES.delivery(n, 'insert_intake'))).toEqual(['insert auditeur_intake']);
    expect(changes(QUERIES.delivery(n, 'coalesce'))).toEqual(['insert auditeur_coalesce']);
  });
});
