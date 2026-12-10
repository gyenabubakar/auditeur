import { describe, expect, it } from 'vitest';
import { filterErrorText } from './filter-error.ts';
import { FilterInputState } from './filter-input.svelte.ts';
import { filterTerms, withoutTerm } from './filter-terms.ts';
import { de } from './translation-de.ts';

function labels(input: FilterInputState): string[] {
  return input.suggestions.map((suggestion) => suggestion.label);
}

describe('FilterInputState', () => {
  it('says why the text does not parse', () => {
    const input = new FilterInputState('outcome:denied');

    expect(input.error).toBeNull();
    input.setText('denied');
    expect(input.error?.problem).toEqual({ code: 'notAFilter', token: 'denied' });
    expect(filterErrorText(input.error!.problem, de.filterErrors)).toMatch(/denied/);
  });

  it('suggests keys for the word at the caret, and values where a key has a fixed set', () => {
    const input = new FilterInputState('outcome:denied act');

    expect(labels(input)).toEqual(['actor:', 'actor_type:', 'action:']);

    input.setText('outcome:');
    expect(labels(input)).toEqual(['allowed', 'denied']);

    input.setText('outcome:d');
    expect(labels(input)).toEqual(['denied']);

    input.setText('actor:ada');
    expect(labels(input)).toEqual([]);
  });

  it('suggests nothing inside a quoted value, and keys again after it', () => {
    const input = new FilterInputState('actor:"Acme a');

    expect(labels(input)).toEqual([]);

    input.setText('actor:"Acme admin" act');
    expect(labels(input)).toEqual(['actor:', 'actor_type:', 'action:']);
  });

  it('replaces the word at the caret, and adds a space after a value', () => {
    const input = new FilterInputState('act created:2026-03');

    input.caret = 3;
    input.accept({ kind: 'key', label: 'actor_type:', insert: 'actor_type:' });
    expect(input.text).toBe('actor_type: created:2026-03');
    expect(input.caret).toBe('actor_type:'.length);

    input.setText('outcome:de');
    input.accept({ kind: 'value', label: 'denied', insert: 'outcome:denied' });
    expect(input.text).toBe('outcome:denied ');
    expect(input.caret).toBe(input.text.length);
  });

  it('moves the highlight around the suggestions, and accepts it', () => {
    const input = new FilterInputState('outcome:');

    input.move(-1);
    expect(input.highlighted).toBe(1);
    input.move(1);
    expect(input.highlighted).toBe(0);
    expect(input.acceptHighlighted()).toBe(true);

    expect(input.text).toBe('outcome:allowed ');
    expect(input.acceptHighlighted()).toBe(false);
  });
});

describe('filterTerms and withoutTerm', () => {
  const ast = {
    action: ['member.*', 'api_key.*'],
    actor: ['CI deploy key'],
    created: [{ gte: '2026-03-01T00:00:00.000Z', lt: '2026-04-01T00:00:00.000Z' }],
    sealed: true,
  };

  it('lists each value as a term, as a filter writes it', () => {
    expect(filterTerms(ast).map((term) => term.text)).toEqual([
      'action:member.*',
      'action:api_key.*',
      'actor:"CI deploy key"',
      expect.stringMatching(/^created:/),
      'sealed:true',
    ]);
  });

  it('removes one term, and a key with no values left', () => {
    const [first, , actor, , sealed] = filterTerms(ast);

    expect(withoutTerm(ast, first!).action).toEqual(['api_key.*']);
    expect(withoutTerm(ast, actor!)).not.toHaveProperty('actor');
    expect(withoutTerm(ast, sealed!)).not.toHaveProperty('sealed');
  });
});
