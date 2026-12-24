import {
  HEALTH,
  KEYS,
  LIFECYCLE,
  markPurged,
  purgeCleanup,
  purgeListed,
  rowWriter,
  runScript,
  TABLES,
} from 'auditeur/sql';
import type {
  Ctx,
  FilterSql,
  Op,
  Row,
  RowFormat,
  SqlDialect,
  SqlExecutor,
  TableKey,
} from 'auditeur/sql';
import { QUERIES, textsOf, timeOf } from '~/sql/queries.ts';
import { COLUMNS, SCHEMA_VERSION, triggersOf } from '~/sql/schema.ts';

const TIME = 'e.happened_at';

const FILTER: FilterSql = {
  time: TIME,
  country: 'e.country',
  timeParam: timeOf,
  // MySQL reads no index for `(time, id) < (x, y)`, but does for a condition on the time.
  olderThan: (time, id) => `(${TIME} <= ${time} and (${TIME} < ${time} or e.id < ${id}))`,
  integerParam: (param) => param,
  oneOf: (column, list) => `${column} in (select value from ${textsOf(list)} listed)`,
  like: (column, pattern) => `${column} like ${pattern}`,
  likeOneOf: (column, list) =>
    `exists (select 1 from ${textsOf(list)} listed where ${column} like listed.value)`,
  // ponytail: no index on changed_fields, so this filter alone reads the tenant's entries. A
  // multi-valued index would refuse an entry whose field name is longer than the index allows.
  changedOneOf: (list) => `json_overlaps(e.changed_fields, cast(${list} as json))`,
};

const FORMAT: RowFormat = {
  time: (iso) => iso.replace('T', ' ').replace('Z', ''),
  bytes: (bytes) => Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength),
  hash: (hex) => Buffer.from(hex, 'hex'),
  keep: (table, column) => `on duplicate key update ${column} = ${table}.${column}`,
};

function text(op: Op): string {
  return QUERIES[op.file](op.name, op.values);
}

function script(exec: SqlExecutor, op: Op, params: readonly unknown[]): Promise<Row[]> {
  return runScript(exec, text(op), params);
}

/** How many rows `auditeur_locks` has per kind. */
const SLOTS = 512;

function slotOf(key: string): number {
  let hash = 0;

  for (let i = 0; i < key.length; i++) hash = (Math.imul(hash, 31) + key.charCodeAt(i)) | 0;

  return (hash >>> 0) % SLOTS;
}

/**
 * Takes a lock per key, until the transaction ends, always in the same order. Two keys can
 * share a lock: they then wait for each other, which is slower but never wrong.
 */
async function lock(exec: SqlExecutor, kind: string, keys: readonly string[]): Promise<Row[]> {
  const slots = [...new Set(keys.map(slotOf))].sort((a, b) => a - b);

  for (const slot of slots) {
    await exec.query('select slot from auditeur_locks where kind = ? and slot = ? for update', [
      kind,
      slot,
    ]);
  }

  return [];
}

/** How many ranges one statement names. */
const RANGES = 1000;

/** Runs a query on ranges of sequences, in parts, and returns the rows of all of them. */
async function overRanges(
  exec: SqlExecutor,
  name: string,
  params: readonly unknown[],
): Promise<Row[]> {
  const ranges = JSON.parse(params[1] as string) as [number, number][];
  const rows: Row[] = [];

  for (let at = 0; at < ranges.length; at += RANGES) {
    const parts = ranges
      .slice(at, at + RANGES)
      .map((range) => `s.sequence between ${Number(range[0])} and ${Number(range[1])}`);
    const op = LIFECYCLE(name, { ranges: `(${parts.join(' or ')})` });

    // One by one: a purge can delete a million entries.
    for (const row of await script(exec, op, [params[0]])) rows.push(row);
  }

  return rows;
}

interface FreshKey {
  kid: string;
  scope: string;
  subject: string | null;
  wrapped: string;
}

type Runs = (exec: SqlExecutor, op: Op, params: readonly unknown[]) => Promise<Row[]>;

/** Operations that need more than their statements in a row. */
const CUSTOM: Record<string, Runs> = {
  'keys.lock': (exec, _op, params) => lock(exec, 'keys', JSON.parse(params[0] as string)),
  'lifecycle.lock': (exec, _op, params) => lock(exec, 'lifecycle', [params[0] as string]),
  // Copies from outboxes go one at a time, until commit: a second copy of the same entries then
  // sees the first and skips them, instead of failing on the duplicate.
  'delivery.forward_lock': (exec) => lock(exec, 'forward', ['']),

  async 'keys.for_entry'(exec, _op, params) {
    const [tenantId, kekId, entryKeys, wanted] = params;

    if (entryKeys !== '[]') {
      await script(exec, KEYS('insert_entry_key'), [tenantId, kekId, entryKeys]);
    }

    if (wanted === '[]') return [];

    return script(exec, KEYS('live', { wanted: '$2' }), [tenantId, wanted]);
  },

  /** Returns every key asked for: one another transaction created first wins. */
  async 'keys.create'(exec, _op, params) {
    const [tenantId, kekId, fresh] = params;

    for (const key of JSON.parse(fresh as string) as FreshKey[]) {
      const values = [tenantId, key.kid, key.scope, key.subject, kekId, key.wrapped];

      try {
        await script(exec, KEYS('insert_key'), values);
      } catch (error) {
        if ((error as { code?: string }).code !== 'ER_DUP_ENTRY') throw error;
      }
    }

    return script(exec, KEYS('created'), [tenantId, fresh]);
  },

  async 'lifecycle.purge_pending'(exec, _op, params) {
    const rows = await overRanges(exec, 'purge_pending', params);

    return [{ pending: String(rows.length > 0) }];
  },

  'lifecycle.gone_entries': (exec, _op, params) => overRanges(exec, 'gone_entries', params),

  async 'lifecycle.run_purge'(exec, _op, params) {
    const [record] = await script(exec, LIFECYCLE('purge_ranges'), params);
    const rows = await overRanges(exec, 'run_purge', [params[0], record!.ranges]);

    return [{ affected: String(rows.reduce((sum, row) => sum + Number(row.affected), 0)) }];
  },

  /**
   * The people whose keys may be deleted: those with no live key, and those whose live key is
   * now locked. A person whose key a write is using right now is left out, since that write
   * gives them an entry, and waiting for it could deadlock with a transaction that writes for
   * several people.
   */
  async 'keys.claim_forgotten'(exec, _op, params) {
    const [tenantId, wanted] = params;
    const live = await script(exec, KEYS('live_subjects'), [tenantId, wanted]);
    const inUse = new Set(live.map((row) => row.subject_id));

    if (live.length > 0) {
      const kids = JSON.stringify(live.map((row) => row.kid));

      for (const row of await script(exec, KEYS('lock_live'), [tenantId, kids])) {
        inUse.delete(row.subject_id!);
      }
    }

    return (JSON.parse(wanted as string) as string[])
      .filter((subject) => !inUse.has(subject))
      .map((subject) => ({ subject_id: subject }));
  },

  async 'delivery.claim_streams'(exec, _op, params) {
    const [now, limit, until] = params;
    const due = await script(exec, { file: 'delivery', name: 'due_streams' }, [now, limit]);

    if (due.length === 0) return [];

    return script(exec, { file: 'delivery', name: 'claim_due' }, [JSON.stringify(due), until]);
  },

  /**
   * MySQL shows a table's triggers only to a user with the TRIGGER right on it, which could also
   * drop them. To a user without it they look missing, so the schema version, which the
   * migration writes after the triggers, has to be enough.
   */
  async 'health.triggers'(exec, op, params) {
    const rows = await script(exec, op, params);
    const shown = await script(exec, HEALTH('sees_triggers'), params);

    // MySQL does not list a right that comes from a role, but shows the triggers it allows.
    if (shown.length === 0 && rows.length > 0) return rows;

    const hidden = (JSON.parse(params[0] as string) as { key: TableKey }[]).filter(
      (table) => !shown.some((row) => row.key === table.key),
    );

    return [
      ...rows,
      ...hidden.flatMap((table) => triggersOf(table.key).map((name) => ({ key: table.key, name }))),
    ];
  },
};

/** What about the server or the session would make a write store something else. */
async function sessionProblems(ctx: Ctx): Promise<string[]> {
  const [session] = await ctx.run(HEALTH('session'), []);
  const modes = (session?.sql_mode ?? '').split(',');
  const problems: string[] = [];

  if (/mariadb/i.test(session?.version ?? '')) {
    problems.push('The server is MariaDB: @auditeur/mysql needs MySQL 8.0.19 or later');
  }

  if (!modes.includes('STRICT_TRANS_TABLES') && !modes.includes('STRICT_ALL_TABLES')) {
    problems.push(
      'sql_mode is not strict, so MySQL cuts long values short without an error: add STRICT_TRANS_TABLES',
    );
  }

  if (modes.includes('NO_BACKSLASH_ESCAPES')) {
    problems.push('sql_mode has NO_BACKSLASH_ESCAPES, which breaks the action filter: remove it');
  }

  return problems;
}

export const MYSQL: SqlDialect = {
  filter: FILTER,
  text,
  run: (exec, op, params) => (CUSTOM[`${op.file}.${op.name}`] ?? script)(exec, op, params),
  deadlockCode: 'ER_LOCK_DEADLOCK',

  schema: {
    version: SCHEMA_VERSION,
    packageName: '@auditeur/mysql',
    columns: COLUMNS,
    nameOf: (key) => TABLES[key],
    triggersOf,
  },

  problems: sessionProblems,
  write: rowWriter(FORMAT),
  purge: purgeListed,
  dropPurged: markPurged,

  async purgeCleanup(ctx, ref, page) {
    // Waits for the writes that are creating a key: a person who gets their first key now looks
    // like one with no live key, whose keys may go. Taken first, so the cleanup holds no rows
    // that such a write waits for. They wait for the cleanup too, so its batches are small.
    await lock(ctx.exec, 'keys', [ref.tenantId]);

    return purgeCleanup(ctx, ref, { ...page, limit: Math.min(page.limit, 1000) });
  },
};
