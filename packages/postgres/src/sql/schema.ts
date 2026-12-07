import { AuditConfigError } from 'auditeur';
import extras0001 from './files/0001-extras.sql?raw';
import tables0001 from './files/0001-tables.sql?raw';
import partitions from './files/partitions.sql?raw';
import rolesInline from './files/roles-inline.sql?raw';
import roles from './files/roles.sql?raw';
import type { Names, TableKey } from './names.ts';

/** The schema version this package writes and expects. Bumped by every migration. */
export const SCHEMA_VERSION = 1;

export interface Column {
  name: string;
  /** As Postgres's `format_type()` writes it. */
  type: string;
  notNull: boolean;
}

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
    col('country', 'character(2)', false),
    col('occurred_at', 'timestamp with time zone', false),
    col('idempotency_key', 'text', false),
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
};

/** Tables made insert-only by triggers. */
export const INSERT_ONLY: readonly TableKey[] = ['events', 'seals'];

export interface SchemaOptions {
  /** Range-partition `auditeur_events` by month of `recorded_at`. Plain SQL setups only. */
  partition?: 'monthly' | null;
}

export interface RolesOptions {
  /** Let the app's role seal inline, which needs the sealer's rights on seals and heads. */
  inline?: boolean;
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
      const partitioned = options.partition === 'monthly';

      return render(tables0001, {
        ...placeholders(names),
        partition_by: partitioned ? ' partition by range (recorded_at)' : '',
        // A unique index on a partitioned table must include the partition key.
        unique: partitioned ? '' : 'unique ',
      });
    },
    extras: (names, options) =>
      render(extras0001, {
        ...placeholders(names),
        partitions: options.partition === 'monthly' ? render(partitions, placeholders(names)) : '',
      }),
  },
];

export function rolesSql(names: Names, options: RolesOptions = {}): string {
  return render(roles, {
    ...placeholders(names),
    schema_name: names.schema === null ? 'current_schema()' : `'${names.schema}'`,
    inline: options.inline === true ? render(rolesInline, placeholders(names)) : '',
  });
}

function placeholders(n: Names): Record<string, string> {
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
    refuse_change: n.refuseChange,
    create_partitions: n.createPartitions,
  };
}

/** Fills `{{name}}` placeholders. A placeholder with no value is a bug, so it throws. */
export function render(template: string, values: Record<string, string>): string {
  return template.replace(/\{\{(\w+)\}\}/g, (_match, name: string) => {
    const value = values[name];

    if (value === undefined) {
      throw new AuditConfigError(`No value for {{${name}}} in Auditeur's SQL`);
    }

    return value;
  });
}
