/** A statement that starts or ends a transaction, or a savepoint. */
type Control = 'begin' | 'commit' | 'rollback' | 'savepoint' | 'rollback_to';

interface Change {
  verb: 'insert' | 'update' | 'delete' | 'merge' | 'truncate';
  /** The table's name without its schema: unquoted names in lowercase, quoted ones as written. */
  table: string;
}

export interface Statement {
  control: Control | null;
  /** The savepoint of `savepoint` and `rollback to`. */
  savepoint: string | null;
  changes: Change[];
}

const IDENT = String.raw`(?:"(?:[^"]|"")+"|[a-z_][a-z0-9_$]*)`;
const QUALIFIED = String.raw`${IDENT}(?:\s*\.\s*${IDENT}){0,2}`;

const CHANGES: [Change['verb'], RegExp][] = [
  ['insert', new RegExp(String.raw`\binsert\s+into\s+(${QUALIFIED})`, 'gi')],
  // Leaves out `for update`, `for no key update`, `on conflict do update`, `when matched then
  // update` and `on update cascade`, which change no other table.
  [
    'update',
    new RegExp(
      String.raw`(?<!\b(?:for|key|do|then|on)\s+)\bupdate\s+(?:only\s+)?(${QUALIFIED})`,
      'gi',
    ),
  ],
  ['delete', new RegExp(String.raw`\bdelete\s+from\s+(?:only\s+)?(${QUALIFIED})`, 'gi')],
  ['merge', new RegExp(String.raw`\bmerge\s+into\s+(?:only\s+)?(${QUALIFIED})`, 'gi')],
  [
    'truncate',
    new RegExp(
      String.raw`\btruncate\s+(?:table\s+)?((?:only\s+)?${QUALIFIED}(?:\s*,\s*(?:only\s+)?${QUALIFIED})*)`,
      'gi',
    ),
  ],
];

const CONTROLS: [Control, RegExp][] = [
  ['begin', /^(?:begin|start\s+transaction)\b/i],
  [
    'rollback_to',
    new RegExp(
      String.raw`^(?:rollback|abort)\s+(?:(?:work|transaction)\s+)?to\s+(?:savepoint\s+)?(${IDENT})`,
      'i',
    ),
  ],
  ['commit', /^(?:commit|end)\b(?!\s+prepared)/i],
  ['rollback', /^(?:rollback|abort)\b(?!\s+prepared)/i],
  ['savepoint', new RegExp(String.raw`^savepoint\s+(${IDENT})`, 'i')],
];

/**
 * What each statement of `sql` does to tables and to the transaction. A heuristic: it reads
 * verbs and the table names after them, with strings and comments left out, not full SQL.
 */
export function statementsOf(sql: string): Statement[] {
  return splitStatements(sql)
    .map((text) => text.trim())
    .filter((text) => text !== '')
    .map(statementOf);
}

function statementOf(text: string): Statement {
  let control: Control | null = null;
  let savepoint: string | null = null;

  for (const [kind, pattern] of CONTROLS) {
    const match = pattern.exec(text);

    if (match !== null) {
      control = kind;
      savepoint = match[1] === undefined ? null : unquote(match[1]);
      break;
    }
  }

  const changes: Change[] = [];

  for (const [verb, pattern] of CHANGES) {
    for (const match of text.matchAll(pattern)) {
      const names = verb === 'truncate' ? match[1]!.split(',') : [match[1]!];

      for (const name of names) changes.push({ verb, table: bareName(name) });
    }
  }

  return { control, savepoint, changes };
}

/** `"Audit".members` is `members`; `public."ApiKeys"` is `ApiKeys`. */
function bareName(qualified: string): string {
  const parts = qualified.replace(/^\s*only\s+/i, '').match(new RegExp(IDENT, 'gi'))!;

  return unquote(parts.at(-1)!);
}

function unquote(name: string): string {
  return name.startsWith('"') ? name.slice(1, -1).replaceAll('""', '"') : name.toLowerCase();
}

/** Splits on `;`, with string literals, dollar quotes and comments blanked out. */
function splitStatements(sql: string): string[] {
  const parts: string[] = [];
  let current = '';
  let i = 0;

  while (i < sql.length) {
    const char = sql[i]!;
    const next = sql[i + 1];

    if (char === '-' && next === '-') {
      const end = sql.indexOf('\n', i);

      i = end === -1 ? sql.length : end;
      current += ' ';
    } else if (char === '/' && next === '*') {
      i = blockCommentEnd(sql, i);
      current += ' ';
    } else if (char === "'") {
      i = stringEnd(sql, i, /e/i.test(sql[i - 1] ?? '') && !/\w/.test(sql[i - 2] ?? ''));
      current += "''";
    } else if (char === '"') {
      const end = identifierEnd(sql, i);

      current += sql.slice(i, end);
      i = end;
    } else if (char === '$' && !/\w/.test(sql[i - 1] ?? '')) {
      const tag = /^\$(?:[a-z_][a-z0-9_]*)?\$/i.exec(sql.slice(i))?.[0];

      if (tag === undefined) {
        current += char;
        i++;
      } else {
        const end = sql.indexOf(tag, i + tag.length);

        i = end === -1 ? sql.length : end + tag.length;
        current += "''";
      }
    } else if (char === ';') {
      parts.push(current);
      current = '';
      i++;
    } else {
      current += char;
      i++;
    }
  }

  parts.push(current);

  return parts;
}

function blockCommentEnd(sql: string, start: number): number {
  let depth = 0;
  let i = start;

  while (i < sql.length) {
    if (sql.startsWith('/*', i)) {
      depth++;
      i += 2;
    } else if (sql.startsWith('*/', i)) {
      depth--;
      i += 2;
      if (depth === 0) return i;
    } else {
      i++;
    }
  }

  return sql.length;
}

function stringEnd(sql: string, start: number, backslashEscapes: boolean): number {
  let i = start + 1;

  while (i < sql.length) {
    if (backslashEscapes && sql[i] === '\\') {
      i += 2;
    } else if (sql[i] === "'") {
      if (sql[i + 1] !== "'") return i + 1;

      i += 2;
    } else {
      i++;
    }
  }

  return sql.length;
}

function identifierEnd(sql: string, start: number): number {
  let i = start + 1;

  while (i < sql.length) {
    if (sql[i] === '"') {
      if (sql[i + 1] !== '"') return i + 1;

      i += 2;
    } else {
      i++;
    }
  }

  return sql.length;
}
