import { AuditConfigError } from 'auditeur';
import type { Names } from './names.ts';

const PLACEHOLDER = /\{\{(\w+)\}\}/g;
const QUERY_START = /^-- name: (\w+)[ \t]*$/m;

/** The `{{name}}` values every query can use: the qualified table and function names. */
export function placeholders(n: Names): Record<string, string> {
  return {
    events: n.events,
    pending: n.pending,
    seals: n.seals,
    heads: n.heads,
    keys: n.keys,
    subjects: n.subjects,
    subject_refs: n.subjectRefs,
    idempotency: n.idempotency,
    meta: n.meta,
    checkpoints: n.checkpoints,
    receipts: n.receipts,
    holds: n.holds,
    purges: n.purges,
    erasures: n.erasures,
    certificates: n.certificates,
    refuse_change: n.refuseChange,
    refuse_duplicate: n.refuseDuplicate,
    create_partitions: n.createPartitions,
    refuse_hold_change: n.refuseHoldChange,
    purge: n.purge,
    drop_purged: n.dropPurged,
    purge_cleanup: n.purgeCleanup,
    purge_steps: n.purgeSteps,
    streams: n.streams,
    alert_states: n.alertStates,
    coalesce: n.coalesce,
    intake: n.intake,
    purge_ranges: n.purgeRanges,
  };
}

/** Fills `{{name}}` placeholders. A placeholder with no value is a bug, so it throws. */
export function render(template: string, values: Record<string, string>): string {
  return template.replace(PLACEHOLDER, (_match, name: string) => {
    const value = values[name];

    if (value === undefined) {
      throw new AuditConfigError(`No value for {{${name}}} in Auditeur's SQL`);
    }

    return value;
  });
}

/**
 * Splits a migration into its statements, at the `--> statement-breakpoint` lines, so a driver
 * that runs one statement per call (Drizzle's own) can apply it. Parts with only comments go.
 */
export function statements(sql: string): string[] {
  return sql
    .split(/^-->\s*statement-breakpoint\s*$/m)
    .map((part) => part.trim())
    .filter((part) =>
      part.split('\n').some((line) => line.trim() !== '' && !line.trim().startsWith('--')),
    );
}

/** Renders one named query of a file, for one set of table names. */
export type Queries = (n: Names, name: string, values?: Record<string, string>) => string;

/**
 * Loads a file of named queries: each starts at a `-- name: <name>` line and runs to the next.
 * In a query, `{{x}}` is a value passed in, else a table name, else another query of the same
 * file (a fragment). Queries rendered with no values are kept per set of names.
 */
export function queries(file: string): Queries {
  const book = parse(file);
  const rendered = new WeakMap<Names, Map<string, string>>();

  function build(n: Names, name: string, values: Record<string, string>): string {
    const text = book.get(name);

    if (text === undefined) throw new AuditConfigError(`No query named ${name} in Auditeur's SQL`);

    const tables = placeholders(n);

    return text.replace(PLACEHOLDER, (_match, key: string) => {
      const value = values[key] ?? tables[key];

      if (value !== undefined) return value;

      if (book.has(key)) return build(n, key, values);

      throw new AuditConfigError(`No value for {{${key}}} in Auditeur's query ${name}`);
    });
  }

  return (n, name, values) => {
    if (values !== undefined) return build(n, name, values);

    let cache = rendered.get(n);

    if (cache === undefined) {
      cache = new Map();
      rendered.set(n, cache);
    }

    let sql = cache.get(name);

    if (sql === undefined) {
      sql = build(n, name, {});
      cache.set(name, sql);
    }

    return sql;
  };
}

function parse(file: string): Map<string, string> {
  const parts = file.split(QUERY_START);
  const book = new Map<string, string>();

  // `split` with a capture group gives [before, name, text, name, text, ...]. Comment lines
  // are for readers of the file: they often name parameters, like `$1`, which a driver that
  // rewrites parameters would take for real ones.
  for (let i = 1; i < parts.length; i += 2) {
    const lines = parts[i + 1]!.split('\n').filter((line) => !line.trimStart().startsWith('--'));

    book.set(parts[i]!, lines.join('\n').trim());
  }

  return book;
}
