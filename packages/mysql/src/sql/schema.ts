import { checkStorage, INSERT_ONLY, migrationSql, render, TABLES } from 'auditeur/sql';
import type { Column, Migration, TableKey } from 'auditeur/sql';
import extras0001 from './files/0001-extras.sql?raw';
import tables0001 from './files/0001-tables.sql?raw';

/** The schema version this package writes and expects. Bumped by every migration. */
export const SCHEMA_VERSION = 1;

const COLLATION = 'utf8mb4_0900_bin';
const OPTIONS = `engine = InnoDB default character set utf8mb4 collate ${COLLATION}`;

function col(name: string, type: string, notNull = true): Column {
  return { name, type, notNull };
}

/** A text column. Its collation is part of the type: another one would mix up IDs. */
function text(name: string, type: string, notNull = true): Column {
  return col(name, `${type} ${COLLATION}`, notNull);
}

const TENANT = text('tenant_id', 'varchar(191)');
const EVENT = text('event_id', 'varchar(48)');
const TIME = 'datetime(3)';

/**
 * The columns the adapter reads and writes, `type` as `information_schema` writes it. `health()`
 * checks the database against this list, and a test checks the migrations against it. Columns
 * are only ever added, never renamed, dropped or retyped.
 */
export const COLUMNS: Record<TableKey, Column[]> = {
  events: [
    TENANT,
    text('id', 'varchar(48)'),
    col('recorded_at', TIME),
    col('format', 'smallint'),
    col('body', 'longblob'),
    col('body_hash', 'varbinary(64)'),
    text('action', 'varchar(255)'),
    text('actor_type', 'varchar(32)'),
    text('actor_id', 'varchar(512)', false),
    text('affected_user_id', 'varchar(512)', false),
    text('target_type', 'varchar(255)', false),
    text('target_id', 'varchar(512)', false),
    text('outcome', 'varchar(32)'),
    col('changed_fields', 'json'),
    text('request_id', 'varchar(512)', false),
    text('call_id', 'varchar(512)', false),
    text('agent_id', 'varchar(255)', false),
    text('agent_name', 'varchar(255)', false),
    text('country', 'varchar(2)', false),
    col('occurred_at', TIME, false),
    text('idempotency_key', 'varchar(512)', false),
    text('tier', 'varchar(255)', false),
    col('happened_at', TIME),
  ],
  pending: [TENANT, text('id', 'varchar(48)'), col('recorded_at', TIME)],
  seals: [
    TENANT,
    col('sequence', 'bigint'),
    EVENT,
    col('prev_hash', 'varbinary(64)', false),
    col('hash', 'varbinary(64)'),
    col('sealed_at', TIME),
  ],
  heads: [TENANT, col('sequence', 'bigint'), col('hash', 'varbinary(64)', false)],
  keys: [
    TENANT,
    text('kid', 'varchar(64)'),
    text('scope', 'varchar(16)'),
    text('subject_id', 'varchar(512)', false),
    text('event_id', 'varchar(48)', false),
    text('kek_id', 'varchar(255)'),
    col('wrapped', 'varbinary(255)', false),
    col('created_at', 'datetime(6)'),
    col('destroyed_at', 'datetime(6)', false),
    text('live_slot', 'varchar(520)', false),
  ],
  subjects: [TENANT, text('subject_id', 'varchar(512)'), col('email_hmac', 'varbinary(64)')],
  subjectRefs: [
    TENANT,
    EVENT,
    text('subject_id', 'varchar(512)'),
    text('role', 'text'),
    col('role_hash', 'binary(16)'),
  ],
  idempotency: [TENANT, text('idempotency_key', 'varchar(512)'), EVENT, col('recorded_at', TIME)],
  meta: [text('key', 'varchar(64)'), text('value', 'varchar(255)')],
  checkpoints: [
    TENANT,
    col('sequence', 'bigint'),
    col('head_hash', 'varbinary(64)'),
    col('created_at', TIME),
    text('key_id', 'varchar(255)'),
    col('signature', 'varbinary(512)'),
  ],
  receipts: [
    text('anchor', 'varchar(255)'),
    TENANT,
    col('sequence', 'bigint'),
    text('receipt', 'longtext', false),
    col('published_at', TIME),
    col('disagrees', 'tinyint(1)'),
  ],
  holds: [
    TENANT,
    text('hold_id', 'varchar(64)'),
    text('subject_id', 'varchar(512)', false),
    col('filter', 'json', false),
    text('reason', 'longtext'),
    text('placed_by', 'varchar(512)'),
    col('placed_at', TIME),
    text('released_by', 'varchar(512)', false),
    col('released_at', TIME, false),
  ],
  purges: [
    TENANT,
    text('purge_id', 'varchar(64)'),
    text('tier', 'varchar(255)'),
    col('before', TIME),
    col('ranges', 'json'),
    col('count', 'bigint'),
    col('created_at', TIME),
    text('key_id', 'varchar(255)'),
    col('signature', 'varbinary(512)'),
  ],
  erasures: [
    TENANT,
    EVENT,
    text('subject_id', 'varchar(512)'),
    text('request_ref', 'longtext', false),
    col('kids_destroyed', 'json'),
    col('entries_affected', 'bigint'),
    col('erased_at', TIME),
  ],
  certificates: [
    TENANT,
    EVENT,
    text('payload', 'longtext'),
    text('key_id', 'varchar(255)'),
    col('signature', 'varbinary(512)'),
  ],
  purgeSteps: [
    TENANT,
    text('purge_id', 'varchar(64)'),
    text('step', 'varchar(16)'),
    col('done_at', TIME),
  ],
  streams: [
    TENANT,
    text('stream_id', 'varchar(255)'),
    text('destination_type', 'varchar(255)'),
    text('config', 'longtext'),
    col('filter', 'json', false),
    text('pii', 'varchar(16)'),
    col('cursor', 'bigint'),
    text('status', 'varchar(16)'),
    col('failures', 'int'),
    text('last_error', 'longtext', false),
    col('last_delivered_at', TIME, false),
    col('next_attempt_at', TIME, false),
    col('created_at', TIME),
  ],
  alertStates: [
    TENANT,
    text('rule_id', 'varchar(255)'),
    col('cursor', 'bigint'),
    col('last_fired_at', TIME, false),
  ],
  coalesce: [
    TENANT,
    text('action', 'varchar(255)'),
    text('key_hash', 'varchar(255)'),
    col('window_start', TIME),
    col('window_end', TIME),
    col('after', 'int'),
    col('count', 'bigint'),
    col('first_at', TIME),
    col('last_at', TIME),
  ],
  intake: [TENANT, text('id', 'varchar(48)'), col('recorded_at', TIME), col('entry', 'json')],
};

/** The triggers that guard an insert-only table, or the holds. MySQL wants a name per table. */
export function triggersOf(key: TableKey): string[] {
  const update = key === 'holds' ? 'release_only' : 'no_update';

  return [`${TABLES[key]}_${update}`, `${TABLES[key]}_no_delete`];
}

const BREAKPOINT = '\n--> statement-breakpoint\n';

/** The triggers that refuse every change to a table, except the ones with a rule of their own. */
function insertOnlyTriggers(): string {
  return INSERT_ONLY.flatMap((key) =>
    triggersOf(key).flatMap((trigger) => {
      const change = trigger.endsWith('_no_update') ? 'update' : 'delete';

      // Written by hand: a purge may delete entries.
      if (key === 'events' && change === 'delete') return [];

      return [
        `drop trigger if exists ${trigger};`,
        `create trigger ${trigger} before ${change} on ${TABLES[key]} for each row\nsignal sqlstate '45000' set message_text = 'auditeur: ${change.toUpperCase()} on ${TABLES[key]} is not allowed, audit tables are insert-only';`,
      ];
    }),
  )
    .map((statement) => `${statement}${BREAKPOINT}`)
    .join('');
}

/** Every migration, oldest first. Each one only adds. */
export const MIGRATIONS: readonly Migration[] = [
  {
    version: 1,
    name: 'init',
    sql(options = {}) {
      const storage = checkStorage(options);

      return migrationSql(storage, {
        tables: render(tables0001, { options: OPTIONS }),
        extras: render(extras0001, {
          insert_only: insertOnlyTriggers(),
          storage_row: storage === null ? '' : `,\n  ('storage', '${storage}')`,
        }),
      });
    },
  },
];
