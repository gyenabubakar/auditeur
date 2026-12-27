import { checkStorage, INSERT_ONLY, migrationSql, render, TABLES } from 'auditeur/sql';
import type { Column, Migration, TableKey } from 'auditeur/sql';
import extras0001 from './files/0001-extras.sql?raw';
import tables0001 from './files/0001-tables.sql?raw';

/** The schema version this package writes and expects. Bumped by every migration. */
export const SCHEMA_VERSION = 1;

/** `name`, `name?` when it can be null, `name:integer` for a type that is not text. */
function cols(...specs: string[]): Column[] {
  return specs.map((spec) => {
    const [name, type = 'text'] = spec.replace('?', '').split(':') as [string, string?];

    return { name, type, notNull: !spec.includes('?') };
  });
}

/**
 * The columns the adapter reads and writes. `health()` checks the database against this list,
 * and a test checks the migrations against it. Columns are only ever added, never renamed,
 * dropped or retyped.
 */
export const COLUMNS: Record<TableKey, Column[]> = {
  events: cols(
    'tenant_id',
    'id',
    'recorded_at',
    'format:integer',
    'body:blob',
    'body_hash',
    'action',
    'actor_type',
    'actor_id?',
    'affected_user_id?',
    'target_type?',
    'target_id?',
    'outcome',
    'changed_fields',
    'request_id?',
    'call_id?',
    'agent_id?',
    'agent_name?',
    'country?',
    'occurred_at?',
    'idempotency_key?',
    'tier?',
    'happened_at',
  ),
  pending: cols('tenant_id', 'id', 'recorded_at'),
  seals: cols('tenant_id', 'sequence:integer', 'event_id', 'prev_hash?', 'hash', 'sealed_at'),
  heads: cols('tenant_id', 'sequence:integer', 'hash?'),
  keys: cols(
    'tenant_id',
    'kid',
    'scope',
    'subject_id?',
    'event_id?',
    'kek_id',
    'wrapped?',
    'created_at',
    'destroyed_at?',
  ),
  subjects: cols('tenant_id', 'subject_id', 'email_hmac'),
  subjectRefs: cols('tenant_id', 'event_id', 'subject_id', 'role'),
  idempotency: cols('tenant_id', 'idempotency_key', 'event_id', 'recorded_at'),
  meta: cols('key', 'value'),
  checkpoints: cols(
    'tenant_id',
    'sequence:integer',
    'head_hash',
    'created_at',
    'key_id',
    'signature',
  ),
  receipts: cols(
    'anchor',
    'tenant_id',
    'sequence:integer',
    'receipt?',
    'published_at',
    'disagrees:integer',
  ),
  holds: cols(
    'tenant_id',
    'hold_id',
    'subject_id?',
    'filter?',
    'reason',
    'placed_by',
    'placed_at',
    'released_by?',
    'released_at?',
  ),
  purges: cols(
    'tenant_id',
    'purge_id',
    'tier',
    'before',
    'ranges',
    'count:integer',
    'created_at',
    'key_id',
    'signature',
  ),
  purgeSteps: cols('tenant_id', 'purge_id', 'step', 'done_at'),
  streams: cols(
    'tenant_id',
    'stream_id',
    'destination_type',
    'config',
    'filter?',
    'pii',
    'cursor:integer',
    'status',
    'failures:integer',
    'last_error?',
    'last_delivered_at?',
    'next_attempt_at?',
    'created_at',
  ),
  alertStates: cols('tenant_id', 'rule_id', 'cursor:integer', 'last_fired_at?'),
  coalesce: cols(
    'tenant_id',
    'action',
    'key_hash',
    'window_start',
    'window_end',
    'after:integer',
    'count:integer',
    'first_at',
    'last_at',
  ),
  intake: cols('tenant_id', 'id', 'recorded_at', 'entry'),
  erasures: cols(
    'tenant_id',
    'event_id',
    'subject_id',
    'request_ref?',
    'kids_destroyed',
    'entries_affected:integer',
    'erased_at',
  ),
  certificates: cols('tenant_id', 'event_id', 'payload', 'key_id', 'signature'),
};

/** The keys of the insert-only tables: a row with one of them is never replaced. */
const UNIQUE: Partial<Record<TableKey, string[][]>> = {
  events: [['tenant_id', 'id']],
  seals: [
    ['tenant_id', 'sequence'],
    ['tenant_id', 'event_id'],
  ],
  checkpoints: [['tenant_id', 'sequence']],
  receipts: [['anchor', 'tenant_id', 'sequence']],
  purges: [['tenant_id', 'purge_id']],
  erasures: [['tenant_id', 'event_id']],
  certificates: [['tenant_id', 'event_id']],
  purgeSteps: [['tenant_id', 'purge_id', 'step']],
};

/**
 * The triggers that guard an insert-only table, or the holds. `insert or replace` runs no delete
 * trigger for the row it replaces, so a third one refuses that.
 */
export function triggersOf(key: TableKey): string[] {
  const update = key === 'holds' ? 'release_only' : 'no_update';

  return [update, 'no_delete', 'no_replace'].map((rule) => `${TABLES[key]}_${rule}`);
}

function trigger(key: TableKey, rule: 'update' | 'delete' | 'replace'): string {
  const table = TABLES[key];
  const event = rule === 'replace' ? 'insert' : rule;
  const taken = UNIQUE[key]!.map(
    (columns) =>
      `exists (select 1 from ${table} where ${columns.map((column) => `${column} = new.${column}`).join(' and ')})`,
  ).join('\n  or ');

  return `create trigger if not exists ${table}_no_${rule} before ${event} on ${table}${rule === 'replace' ? `\nwhen ${taken}` : ''}
begin
  select raise(abort, 'auditeur: ${rule.toUpperCase()} on ${table} is not allowed, audit tables are insert-only');
end;
--> statement-breakpoint
`;
}

/** The triggers that refuse every change to a table, except the ones with a rule of their own. */
function insertOnlyTriggers(): string {
  return INSERT_ONLY.flatMap((key) => [
    trigger(key, 'update'),
    // Written by hand: a purge may delete entries.
    ...(key === 'events' ? [] : [trigger(key, 'delete')]),
    trigger(key, 'replace'),
  ]).join('');
}

/** Every migration, oldest first. Each one only adds. */
export const MIGRATIONS: readonly Migration[] = [
  {
    version: 1,
    name: 'init',
    sql(options = {}) {
      const storage = checkStorage(options);

      return migrationSql(storage, {
        tables: tables0001,
        extras: render(extras0001, {
          insert_only: insertOnlyTriggers(),
          storage_row: storage === null ? '' : `,\n  ('storage', '${storage}')`,
        }),
      });
    },
  },
];
