import type { FilterProblem } from 'auditeur/filter';
import type { FilterErrorText } from './translation-types.js';

/** Why a filter does not parse, in the language of `text`, such as `en.filterErrors`. */
export function filterErrorText(problem: FilterProblem, text: FilterErrorText): string {
  switch (problem.code) {
    case 'notAFilter':
      return text.notAFilter(problem.token);

    case 'unknownKey':
      return text.unknownKey(problem.key);

    case 'noValue':
      return text.noValue(problem.key);

    case 'controlCharacters':
      return text.controlCharacters(problem.key);

    case 'badValue':
      return text.badValue[problem.key](problem.value);

    case 'emptyRange':
      return text.emptyRange(problem.from, problem.to);

    case 'unclosedQuote':
      return text.unclosedQuote;
  }
}
