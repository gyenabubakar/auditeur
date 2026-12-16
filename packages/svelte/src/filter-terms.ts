import { formatFilter } from 'auditeur/filter';
import type { FilterAst } from 'auditeur/filter';

/** One `key:value` of a filter, shown as a chip. */
export interface FilterTerm {
  key: keyof FilterAst;
  /** The index of the value under its key. */
  index: number;
  /** As written in a filter, such as `outcome:denied`. */
  text: string;
}

/** The filter's terms, in the order `formatFilter` writes them. */
export function filterTerms(ast: FilterAst): FilterTerm[] {
  const terms: FilterTerm[] = [];

  for (const [key, values] of Object.entries(ast) as [keyof FilterAst, unknown][]) {
    if (values === undefined) continue;

    if (!Array.isArray(values)) {
      terms.push({ key, index: 0, text: formatFilter({ [key]: values }) });
      continue;
    }

    values.forEach((value: unknown, index) => {
      terms.push({ key, index, text: formatFilter({ [key]: [value] }) });
    });
  }

  return terms;
}

/** The filter without one term. A key left with no values is removed. */
export function withoutTerm(ast: FilterAst, term: FilterTerm): FilterAst {
  const next: Record<string, unknown> = { ...ast };
  const values = next[term.key];

  if (!Array.isArray(values)) {
    delete next[term.key];
    return next as FilterAst;
  }

  const kept = values.filter((_value: unknown, index) => index !== term.index);

  if (kept.length === 0) delete next[term.key];
  else next[term.key] = kept;

  return next as FilterAst;
}
