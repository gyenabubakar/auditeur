import { AuditValidationError, FILTER_KEYS, FILTER_VALUES, parseFilter } from 'auditeur/filter';
import type { StringKey } from 'auditeur/filter';

export interface FilterSuggestion {
  kind: 'key' | 'value';
  /** What is shown, such as `actor_type:`. */
  label: string;
  /** What replaces the word at the caret. */
  insert: string;
}

interface Word {
  start: number;
  end: number;
  /** The word up to the caret. */
  typed: string;
}

/**
 * The text of a filter input: whether it parses, and suggestions for the word at the caret.
 * A word without a colon gets keys; `key:` gets the values a key accepts, where the set is
 * fixed, such as `outcome:`.
 */
export class FilterInputState {
  text = $state('');
  caret = $state(0);
  /** The suggestion the arrow keys are on, or -1. */
  highlighted = $state(-1);
  readonly error = $derived(parseError(this.text));
  readonly suggestions: FilterSuggestion[] = $derived(
    insideQuotes(this.text, this.caret) ? [] : suggestionsFor(wordAt(this.text, this.caret)),
  );

  constructor(text = '') {
    this.setText(text);
  }

  setText(text: string, caret = text.length): void {
    this.text = text;
    this.caret = caret;
    this.highlighted = -1;
  }

  /** Moves the highlight by `step`, wrapping around. */
  move(step: number): void {
    const count = this.suggestions.length;

    if (count === 0) return;

    const from = this.highlighted < 0 && step < 0 ? count : this.highlighted;

    this.highlighted = (((from + step) % count) + count) % count;
  }

  /** Replaces the word at the caret with the suggestion. */
  accept(suggestion: FilterSuggestion): void {
    const word = wordAt(this.text, this.caret);
    const after = this.text.slice(word.end);
    const space = suggestion.kind === 'value' && !after.startsWith(' ') ? ' ' : '';
    const before = this.text.slice(0, word.start) + suggestion.insert + space;

    this.setText(before + after, before.length);
  }

  /** The highlighted suggestion, accepted. Returns false when nothing is highlighted. */
  acceptHighlighted(): boolean {
    const suggestion = this.suggestions[this.highlighted];

    if (suggestion === undefined) return false;

    this.accept(suggestion);
    return true;
  }
}

function parseError(text: string): string | null {
  try {
    parseFilter(text);
    return null;
  } catch (error) {
    if (error instanceof AuditValidationError) return error.message;

    throw error;
  }
}

/** Within a quoted value, such as `actor:"Acme a`, a word is part of the value, not a key. */
function insideQuotes(text: string, caret: number): boolean {
  return text.slice(0, caret).split('"').length % 2 === 0;
}

function wordAt(text: string, caret: number): Word {
  const at = Math.min(Math.max(caret, 0), text.length);
  const start = text.slice(0, at).search(/\S*$/);
  const rest = text.slice(at).search(/\s/);
  const end = rest === -1 ? text.length : at + rest;

  return { start, end, typed: text.slice(start, at) };
}

function suggestionsFor(word: Word): FilterSuggestion[] {
  const colon = word.typed.indexOf(':');

  if (colon === -1) {
    const typed = word.typed.toLowerCase();

    return FILTER_KEYS.filter((key) => key.startsWith(typed)).map((key) => ({
      kind: 'key',
      label: `${key}:`,
      insert: `${key}:`,
    }));
  }

  const key = word.typed.slice(0, colon) as StringKey;
  const typed = word.typed.slice(colon + 1).toLowerCase();
  const values = Object.hasOwn(FILTER_VALUES, key) ? (FILTER_VALUES[key] ?? []) : [];

  return values
    .filter((value) => value.startsWith(typed) && value !== typed)
    .map((value) => ({ kind: 'value', label: value, insert: `${key}:${value}` }));
}
