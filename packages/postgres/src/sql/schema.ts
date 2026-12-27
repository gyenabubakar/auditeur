import { AuditConfigError } from 'auditeur';
import { render, statements, TABLES, tablesOf } from 'auditeur/sql';
import type { Column, StorageSide, TableKey } from 'auditeur/sql';
import extras0001 from './files/0001-extras.sql?raw';
import tables0001 from './files/0001-tables.sql?raw';
import forgetKeys from './files/forget-keys.sql?raw';
import lockKeys from './files/lock-keys.sql?raw';
import partitions from './files/partitions.sql?raw';
import rolesApp from './files/roles-app.sql?raw';
import rolesInline from './files/roles-inline.sql?raw';
import rolesLog from './files/roles-log.sql?raw';
import roles from './files/roles.sql?raw';
import { placeholders } from './render.ts';
import type { Names } from './names.ts';

/** The schema version this package writes and expects. Bumped by every migration. */
export const SCHEMA_VERSION = 1;

/** `type` is as Postgres's `format_type()` writes it. */
function col(name: string, type: string, notNull = true): Column {
  return { name, type, notNull };
}

/**
 * The columns the adapter reads and writes. `health()` checks the database against this list,
 * and a test checks the SQL migrations and the Drizzle tables against it. Columns are only
 * ever added, never renamed, dropped or retyped.
 */
export const COLUMNS: Record<TableKey, Column[]> = {
  events: [
    col('tenant_id', 'text'),
    col('recorded_at', 'timestamp with time zone'),
    col('id', 'text'),
    col('format', 'smallint'),
    col('body', 'bytea'),
    col('body_hash', 'bytea'),
    col('action', 'text'),
    col('actor_type', 'text'),
    col('actor_id', 'text', false),
    col('affected_user_id', 'text', false),
    col('target_type', 'text', false),
    col('target_id', 'text', false),
    col('outcome', 'text'),
    col('changed_fields', 'text[]'),
    col('request_id', 'text', false),
    col('call_id', 'text', false),
    col('agent_id', 'text', false),
    col('agent_name', 'text', false),
    col('country', 'character(2)', false),
    col('occurred_at', 'timestamp with time zone', false),
    col('idempotency_key', 'text', false),
    col('tier', 'text', false),
  ],
  pending: [
    col('tenant_id', 'text'),
    col('id', 'text'),
    col('recorded_at', 'timestamp with time zone'),
  ],
  seals: [
    col('tenant_id', 'text'),
    col('sequence', 'bigint'),
    col('event_id', 'text'),
    col('prev_hash', 'bytea', false),
    col('hash', 'bytea'),
    col('sealed_at', 'timestamp with time zone'),
  ],
  heads: [col('tenant_id', 'text'), col('sequence', 'bigint'), col('hash', 'bytea', false)],
  keys: [
    col('tenant_id', 'text'),
    col('kid', 'text'),
    col('scope', 'text'),
    col('subject_id', 'text', false),
    col('event_id', 'text', false),
    col('kek_id', 'text'),
    col('wrapped', 'bytea', false),
    col('created_at', 'timestamp with time zone'),
    col('destroyed_at', 'timestamp with time zone', false),
  ],
  subjects: [col('tenant_id', 'text'), col('subject_id', 'text'), col('email_hmac', 'bytea')],
  subjectRefs: [
    col('tenant_id', 'text'),
    col('event_id', 'text'),
    col('subject_id', 'text'),
    col('role', 'text'),
  ],
  idempotency: [
    col('tenant_id', 'text'),
    col('idempotency_key', 'text'),
    col('event_id', 'text'),
    col('recorded_at', 'timestamp with time zone'),
  ],
  meta: [col('key', 'text'), col('value', 'text')],
  checkpoints: [
    col('tenant_id', 'text'),
    col('sequence', 'bigint'),
    col('head_hash', 'bytea'),
    col('created_at', 'timestamp with time zone'),
    col('key_id', 'text'),
    col('signature', 'bytea'),
  ],
  receipts: [
    col('anchor', 'text'),
    col('tenant_id', 'text'),
    col('sequence', 'bigint'),
    col('receipt', 'text', false),
    col('published_at', 'timestamp with time zone'),
    col('disagrees', 'boolean'),
  ],
  holds: [
    col('tenant_id', 'text'),
    col('hold_id', 'text'),
    col('subject_id', 'text', false),
    col('filter', 'jsonb', false),
    col('reason', 'text'),
    col('placed_by', 'text'),
    col('placed_at', 'timestamp with time zone'),
    col('released_by', 'text', false),
    col('released_at', 'timestamp with time zone', false),
  ],
  purges: [
    col('tenant_id', 'text'),
    col('purge_id', 'text'),
    col('tier', 'text'),
    col('before', 'timestamp with time zone'),
    col('ranges', 'jsonb'),
    col('count', 'bigint'),
    col('created_at', 'timestamp with time zone'),
    col('key_id', 'text'),
    col('signature', 'bytea'),
  ],
  erasures: [
    col('tenant_id', 'text'),
    col('event_id', 'text'),
    col('subject_id', 'text'),
    col('request_ref', 'text', false),
    col('kids_destroyed', 'jsonb'),
    col('entries_affected', 'bigint'),
    col('erased_at', 'timestamp with time zone'),
  ],
  certificates: [
    col('tenant_id', 'text'),
    col('event_id', 'text'),
    col('payload', 'text'),
    col('key_id', 'text'),
    col('signature', 'bytea'),
  ],
  purgeSteps: [
    col('tenant_id', 'text'),
    col('purge_id', 'text'),
    col('step', 'text'),
    col('done_at', 'timestamp with time zone'),
  ],
  streams: [
    col('tenant_id', 'text'),
    col('stream_id', 'text'),
    col('destination_type', 'text'),
    col('config', 'text'),
    col('filter', 'jsonb', false),
    col('pii', 'text'),
    col('cursor', 'bigint'),
    col('status', 'text'),
    col('failures', 'integer'),
    col('last_error', 'text', false),
    col('last_delivered_at', 'timestamp with time zone', false),
    col('next_attempt_at', 'timestamp with time zone', false),
    col('created_at', 'timestamp with time zone'),
  ],
  alertStates: [
    col('tenant_id', 'text'),
    col('rule_id', 'text'),
    col('cursor', 'bigint'),
    col('last_fired_at', 'timestamp with time zone', false),
  ],
  coalesce: [
    col('tenant_id', 'text'),
    col('action', 'text'),
    col('key_hash', 'text'),
    col('window_start', 'timestamp with time zone'),
    col('window_end', 'timestamp with time zone'),
    col('after', 'integer'),
    col('count', 'bigint'),
    col('first_at', 'timestamp with time zone'),
    col('last_at', 'timestamp with time zone'),
  ],
  intake: [
    col('tenant_id', 'text'),
    col('id', 'text'),
    col('recorded_at', 'timestamp with time zone'),
    col('entry', 'jsonb'),
  ],
};

export interface SchemaOptions {
  /** Range-partition `auditeur_events` by month of `recorded_at`. Plain SQL setups only. */
  partition?: 'monthly' | null;
  /** With split storage, which database these tables are for. */
  storage?: StorageSide | null;
}

export interface RolesOptions {
  /** Let the app's role seal inline, which needs the sealer's rights on seals and heads. */
  inline?: boolean;
  /** With split storage, which database the grants are for. */
  storage?: StorageSide | null;
}

const BREAKPOINT = '\n--> statement-breakpoint\n';

/** Keeps the statements that `keep` picks. */
function only(sql: string, keep: (statement: string) => boolean): string {
  return `${statements(sql).filter(keep).join(BREAKPOINT)}\n`;
}

/** The table a `create table` or `create index` statement is about. */
function tableOf(statement: string, names: Names): TableKey | undefined {
  const name = /create table ([\w.]+)|\bindex \w+ on ([\w.]+)/.exec(statement);
  const qualified = name?.[1] ?? name?.[2];

  return (Object.keys(TABLES) as TableKey[]).find((key) => names[key] === qualified);
}

function checkStorage(options: SchemaOptions): StorageSide | null {
  const storage = options.storage ?? null;

  if (storage !== null && storage !== 'app' && storage !== 'log') {
    throw new AuditConfigError(`storage must be app or log, not "${String(storage)}"`);
  }

  if (storage === 'app' && options.partition === 'monthly') {
    throw new AuditConfigError(
      'Partitions are for auditeur_events, in the log database: drop --partition for the app database',
    );
  }

  return storage;
}

export interface Migration {
  version: number;
  name: string;
  /** Tables and indexes. Drizzle apps get these from drizzle-kit instead. */
  tables(names: Names, options: SchemaOptions): string;
  /** Triggers, partitions and the schema version: what Drizzle cannot express. */
  extras(names: Names, options: SchemaOptions): string;
}

/** Every migration, oldest first. Each one only adds. */
export const MIGRATIONS: readonly Migration[] = [
  {
    version: 1,
    name: 'init',
    tables: (names, options) => {
      const storage = checkStorage(options);
      const partitioned = options.partition === 'monthly';
      const sql = render(tables0001, {
        ...placeholders(names),
        partition_by: partitioned ? ' partition by range (recorded_at)' : '',
        // A unique index on a partitioned table must include the partition key.
        unique: partitioned ? '' : 'unique ',
      });

      if (storage === null) return sql;

      const kept = tablesOf(storage);

      return only(sql, (statement) => kept.includes(tableOf(statement, names)!));
    },
    extras: (names, options) => {
      const storage = checkStorage(options);
      const sql = render(extras0001, {
        ...placeholders(names),
        partitions: options.partition === 'monthly' ? render(partitions, placeholders(names)) : '',
        forget_keys: storage === 'log' ? '' : render(forgetKeys, placeholders(names)),
        lock_keys: storage === 'log' ? '' : render(lockKeys, placeholders(names)),
        storage_row: storage === null ? '' : `,\n  ('storage', '${storage}')`,
      });

      // The app database has no insert-only tables and no purge: only the schema version.
      if (storage === 'app') {
        return only(sql, (statement) => statement.includes(`insert into ${names.meta} `));
      }

      return sql;
    },
  },
];

export function rolesSql(names: Names, options: RolesOptions = {}): string {
  const storage = options.storage ?? null;
  const values = placeholders(names);
  const inline = options.inline === true ? render(rolesInline, values) : '';
  // In one database the purge functions delete keys for the purger; in the app database of
  // split storage they are out of reach, so it needs the right itself.
  const purgerKeys = storage === 'app' ? `grant delete on ${names.keys} to auditeur_purger;\n` : '';
  const log = render(rolesLog, { ...values, inline });
  const app = render(rolesApp, { ...values, purger_keys: purgerKeys });

  return render(roles, {
    ...values,
    schema_name: names.schema === null ? 'current_schema()' : `'${names.schema}'`,
    log: storage === 'app' ? '' : log,
    app: storage === 'log' ? '' : app,
  });
}
