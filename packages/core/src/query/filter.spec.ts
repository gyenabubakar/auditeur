import { describe, expect, it } from 'vitest';
import { AuditFilterError, AuditValidationError } from '~/errors.ts';
import type { FilterProblem } from '~/errors.ts';
import { FILTER_ERROR_TEXTS, filterErrorText } from './filter-errors.ts';
import { filter, formatFilter, normalizeFilter, parseFilter } from './filter.ts';

describe('the filter language', () => {
  it('reads keys, ORs values of one key, and keeps quoted values whole', () => {
    expect(
      parseFilter(
        'action:member.removed action:api_key.revoked outcome:denied actor:"CI deploy key" sealed:true',
      ),
    ).toEqual({
      action: ['member.removed', 'api_key.revoked'],
      outcome: ['denied'],
      actor: ['CI deploy key'],
      sealed: true,
    });
  });

  it('turns created: into UTC ranges: a month, a day, a range, and comparisons', () => {
    expect(parseFilter('created:2026-03').created).toEqual([
      { gte: '2026-03-01T00:00:00.000Z', lt: '2026-04-01T00:00:00.000Z' },
    ]);
    expect(parseFilter('created:2026-12-31').created).toEqual([
      { gte: '2026-12-31T00:00:00.000Z', lt: '2027-01-01T00:00:00.000Z' },
    ]);
    expect(parseFilter('created:2026-03-01..2026-03-15').created).toEqual([
      { gte: '2026-03-01T00:00:00.000Z', lt: '2026-03-16T00:00:00.000Z' },
    ]);
    expect(parseFilter('created:>=2026-03 created:<2026').created).toEqual([
      { gte: '2026-03-01T00:00:00.000Z' },
      { lt: '2026-01-01T00:00:00.000Z' },
    ]);
  });

  it('refuses free text, unknown keys and bad values, naming what is allowed', () => {
    expect(() => parseFilter('jane')).toThrow(/no free-text search.*actor:, actor_type:/);
    expect(() => parseFilter('who:jane')).toThrow(/Unknown filter key "who:"/);
    expect(() => parseFilter('constructor:x')).toThrow(/Unknown filter key "constructor:"/);
    expect(() => normalizeFilter({ constructor: 'x' } as never)).toThrow(/Unknown filter key/);

    expect(() => parseFilter('outcome:maybe')).toThrow(/allowed or denied/);
    expect(() => parseFilter('created:2026-02-30')).toThrow(AuditValidationError);
    expect(() => parseFilter('created:2026-03..2026-02')).toThrow(/is not before/);

    expect(() => parseFilter('actor:"open')).toThrow(/not closed/);
    expect(() => parseFilter('country:gh')).toThrow(/two capital letters/);
  });

  it('takes times only in RFC 3339 with a zone, and no control characters', () => {
    expect(parseFilter('created:2026-03-01T10:00:00Z').created).toEqual([
      { gte: '2026-03-01T10:00:00.000Z', lt: '2026-03-01T10:00:00.001Z' },
    ]);
    // Read in the server's own zone, these would mean different times on different servers.
    expect(() => parseFilter('created:2026-3')).toThrow(AuditValidationError);
    expect(() => parseFilter('created:12')).toThrow(AuditValidationError);
    expect(() => parseFilter('created:2026-03-01T10:00:00')).toThrow(AuditValidationError);
    expect(() => normalizeFilter({ created: { gte: 'March 1' } })).toThrow(/RFC 3339/);
    expect(() => parseFilter('actor:"x\n=HYPERLINK(1)"')).toThrow(/control characters/);
  });

  it('builds the same AST from a string, the builder and a plain object', () => {
    const fromText = parseFilter('action:member.* outcome:denied created:2026-03');
    const fromBuilder = filter().action('member.*').outcome('denied').created('2026-03').ast;
    const fromObject = normalizeFilter({
      action: 'member.*',
      outcome: ['denied'],
      created: { gte: '2026-03-01', lt: '2026-04-01' },
    });

    expect(fromBuilder).toEqual(fromText);
    expect(fromObject).toEqual(fromText);
    expect(normalizeFilter({ action: 'member.*', outcome: 'denied', created: '2026-03' })).toEqual(
      fromText,
    );
    expect(
      normalizeFilter({ created: ['2026-03', { gte: '2026-05-01', lt: '2026-06-01' }] }).created,
    ).toEqual([
      { gte: '2026-03-01T00:00:00.000Z', lt: '2026-04-01T00:00:00.000Z' },
      { gte: '2026-05-01T00:00:00.000Z', lt: '2026-06-01T00:00:00.000Z' },
    ]);
  });

  it('formats an AST back to text that parses to the same AST', () => {
    const ast = parseFilter(
      'actor:"Ada \\"the\\" admin" action:member.* created:2026-03-01..2026-03-15 created:>=2026-06 sealed:false',
    );

    expect(parseFilter(formatFilter(ast))).toEqual(ast);
    expect(ast.actor).toEqual(['Ada "the" admin']);
  });

  it('says why a filter does not parse with a code and its values, for any language', () => {
    function problemOf(text: string): unknown {
      try {
        parseFilter(text);
      } catch (error) {
        expect(error).toBeInstanceOf(AuditFilterError);
        expect(error).toBeInstanceOf(AuditValidationError);

        return (error as AuditFilterError).problem;
      }

      throw new Error(`${text} parsed`);
    }

    expect(problemOf('ada')).toEqual({ code: 'notAFilter', token: 'ada' });
    expect(problemOf('who:ada')).toEqual({ code: 'unknownKey', key: 'who' });
    expect(problemOf('actor:')).toEqual({ code: 'noValue', key: 'actor' });
    expect(problemOf('actor:"a\u0007"')).toEqual({ code: 'controlCharacters', key: 'actor' });
    expect(problemOf('country:ghana')).toEqual({
      code: 'badValue',
      key: 'country',
      value: 'ghana',
    });

    expect(problemOf('created:2026-02-30')).toEqual({
      code: 'badValue',
      key: 'created',
      value: '2026-02-30',
    });
    expect(problemOf('created:2026-04..2026-03')).toEqual({
      code: 'emptyRange',
      from: '2026-04-01T00:00:00.000Z',
      to: '2026-04-01T00:00:00.000Z',
    });
    expect(problemOf('actor:"Ada')).toEqual({ code: 'unclosedQuote' });

    const problems = ['ada', 'who:ada', 'actor:', 'actor:"a\u0007"', 'created:2026-04..2026-03']
      .concat(['actor:"Ada', ...Object.keys(FILTER_ERROR_TEXTS.en.badValue).map((k) => `${k}:§`)])
      .map((text) => problemOf(text) as FilterProblem);

    for (const [locale, text] of Object.entries(FILTER_ERROR_TEXTS)) {
      for (const problem of problems) {
        expect(filterErrorText(problem, text), `${problem.code} in ${locale}`).not.toBe('');
      }
    }

    expect(filterErrorText(problemOf('land:DE') as FilterProblem, FILTER_ERROR_TEXTS.de)).toBe(
      'Es gibt keinen Filter „land:“',
    );
    expect(filterErrorText(problemOf('ada') as FilterProblem)).toMatch(/^"ada" is not a filter/);
  });
});
