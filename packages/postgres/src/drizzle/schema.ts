// Auditeur's tables for drizzle-kit. Re-export them from your schema:
//
//   export * from '@auditeur/postgres/drizzle/schema';
//
// They match the SQL migrations exactly. Do not edit them: the adapter, the sealer and the
// verifier depend on every column. drizzle-kit cannot express the insert-only triggers, so
// apply those as a custom migration too (`npx auditeur generate --orm drizzle`).
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  bytea,
  char,
  check,
  index,
  integer,
  jsonb,
  pgSchema,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

// Written as Postgres stores it, so drizzle-kit sees no difference from the SQL migration.
const MS_NOW = sql`date_trunc('milliseconds'::text, clock_timestamp())`;

function timestamptz(name: string) {
  return timestamp(name, { withTimezone: true, mode: 'string' });
}

export interface AuditeurTablesOptions {
  /** The Postgres schema, such as `audit`. Pass the same `schema` to the adapter. */
  schema?: string;
}

/**
 * Auditeur's tables, in a Postgres schema of your choice. Export everything it returns,
 * `auditeurSchema` included: drizzle-kit only creates, and keeps, a schema it is given.
 *
 * ```ts
 * export const { auditeurSchema, auditeurEvents, ... } = auditeurTables({ schema: 'audit' });
 * ```
 */
export function auditeurTables(options: AuditeurTablesOptions = {}) {
  const auditeurSchema = options.schema === undefined ? undefined : pgSchema(options.schema);
  // The two differ only in the schema name their types carry.
  const table = (auditeurSchema === undefined ? pgTable : auditeurSchema.table) as typeof pgTable;

  const auditeurEvents = table(
    'auditeur_events',
    {
      tenantId: text('tenant_id').notNull(),
      recordedAt: timestamptz('recorded_at').notNull().default(MS_NOW),
      id: text('id').notNull(),
      format: smallint('format').notNull(),
      body: bytea('body').notNull(),
      bodyHash: bytea('body_hash').notNull(),
      action: text('action').notNull(),
      actorType: text('actor_type').notNull(),
      actorId: text('actor_id'),
      affectedUserId: text('affected_user_id'),
      targetType: text('target_type'),
      targetId: text('target_id'),
      outcome: text('outcome').notNull(),
      changedFields: text('changed_fields')
        .array()
        .notNull()
        .default(sql`'{}'`),
      requestId: text('request_id'),
      callId: text('call_id'),
      agentId: text('agent_id'),
      agentName: text('agent_name'),
      country: char('country', { length: 2 }),
      occurredAt: timestamptz('occurred_at'),
      idempotencyKey: text('idempotency_key'),
      tier: text('tier'),
    },
    (t) => [
      primaryKey({ name: 'auditeur_events_pkey', columns: [t.tenantId, t.recordedAt, t.id] }),
      uniqueIndex('auditeur_events_id').on(t.tenantId, t.id),
      index('auditeur_events_time').on(
        t.tenantId,
        sql`(coalesce(${t.occurredAt}, ${t.recordedAt})) desc`,
        t.id.desc(),
      ),
      index('auditeur_events_action').on(
        t.tenantId,
        t.action.op('text_pattern_ops'),
        sql`(coalesce(${t.occurredAt}, ${t.recordedAt})) desc`,
        t.id.desc(),
      ),
      index('auditeur_events_actor')
        .on(
          t.tenantId,
          t.actorId,
          sql`(coalesce(${t.occurredAt}, ${t.recordedAt})) desc`,
          t.id.desc(),
        )
        .where(sql`${t.actorId} is not null`),
      index('auditeur_events_affected_user')
        .on(
          t.tenantId,
          t.affectedUserId,
          sql`(coalesce(${t.occurredAt}, ${t.recordedAt})) desc`,
          t.id.desc(),
        )
        .where(sql`${t.affectedUserId} is not null`),
      index('auditeur_events_target')
        .on(t.tenantId, t.targetType, t.targetId)
        .where(sql`${t.targetType} is not null`),
      index('auditeur_events_target_id')
        .on(
          t.tenantId,
          t.targetId,
          sql`(coalesce(${t.occurredAt}, ${t.recordedAt})) desc`,
          t.id.desc(),
        )
        .where(sql`${t.targetId} is not null`),
      index('auditeur_events_request')
        .on(t.tenantId, t.requestId)
        .where(sql`${t.requestId} is not null`),
      index('auditeur_events_call')
        .on(t.tenantId, t.callId)
        .where(sql`${t.callId} is not null`),
      index('auditeur_events_agent_id')
        .on(
          t.tenantId,
          t.agentId,
          sql`(coalesce(${t.occurredAt}, ${t.recordedAt})) desc`,
          t.id.desc(),
        )
        .where(sql`${t.agentId} is not null`),
      index('auditeur_events_agent_name')
        .on(
          t.tenantId,
          t.agentName,
          sql`(coalesce(${t.occurredAt}, ${t.recordedAt})) desc`,
          t.id.desc(),
        )
        .where(sql`${t.agentName} is not null`),
      index('auditeur_events_changed_fields').using('gin', t.changedFields),
    ],
  );

  const auditeurPending = table(
    'auditeur_pending',
    {
      tenantId: text('tenant_id').notNull(),
      id: text('id').notNull(),
      recordedAt: timestamptz('recorded_at').notNull(),
    },
    (t) => [
      primaryKey({ name: 'auditeur_pending_pkey', columns: [t.tenantId, t.id] }),
      index('auditeur_pending_order').on(t.tenantId, t.recordedAt, t.id),
    ],
  );

  const auditeurSeals = table(
    'auditeur_seals',
    {
      tenantId: text('tenant_id').notNull(),
      sequence: bigint('sequence', { mode: 'number' }).notNull(),
      eventId: text('event_id').notNull(),
      prevHash: bytea('prev_hash'),
      hash: bytea('hash').notNull(),
      sealedAt: timestamptz('sealed_at').notNull().default(MS_NOW),
    },
    (t) => [
      primaryKey({ name: 'auditeur_seals_pkey', columns: [t.tenantId, t.sequence] }),
      unique('auditeur_seals_event').on(t.tenantId, t.eventId),
      check(
        'auditeur_seals_link',
        sql`${t.sequence} >= 1 and (${t.sequence} = 1) = (${t.prevHash} is null)`,
      ),
    ],
  );

  const auditeurChainHeads = table(
    'auditeur_chain_heads',
    {
      tenantId: text('tenant_id').notNull(),
      sequence: bigint('sequence', { mode: 'number' }).notNull(),
      hash: bytea('hash'),
    },
    (t) => [
      primaryKey({ name: 'auditeur_chain_heads_pkey', columns: [t.tenantId] }),
      check('auditeur_chain_heads_hash', sql`(${t.sequence} = 0) = (${t.hash} is null)`),
    ],
  );

  const auditeurKeys = table(
    'auditeur_keys',
    {
      tenantId: text('tenant_id').notNull(),
      kid: text('kid').notNull(),
      scope: text('scope').notNull(),
      subjectId: text('subject_id'),
      eventId: text('event_id'),
      kekId: text('kek_id').notNull(),
      wrapped: bytea('wrapped'),
      createdAt: timestamptz('created_at')
        .notNull()
        .default(sql`clock_timestamp()`),
      destroyedAt: timestamptz('destroyed_at'),
    },
    (t) => [
      primaryKey({ name: 'auditeur_keys_pkey', columns: [t.tenantId, t.kid] }),
      check(
        'auditeur_keys_scope',
        sql`${t.scope} in ('subject', 'entry', 'secret-hmac', 'index', 'config')`,
      ),
      check('auditeur_keys_subject', sql`(${t.scope} = 'subject') = (${t.subjectId} is not null)`),
      check(
        'auditeur_keys_destroyed',
        sql`(${t.wrapped} is null) = (${t.destroyedAt} is not null)`,
      ),
      uniqueIndex('auditeur_keys_one_per_subject')
        .on(t.tenantId, t.subjectId)
        .where(sql`${t.scope} = 'subject' and ${t.destroyedAt} is null`),
      uniqueIndex('auditeur_keys_one_per_tenant')
        .on(t.tenantId, t.scope)
        .where(sql`${t.scope} in ('secret-hmac', 'index', 'config') and ${t.destroyedAt} is null`),
      index('auditeur_keys_subject')
        .on(t.tenantId, t.subjectId)
        .where(sql`${t.subjectId} is not null`),
      index('auditeur_keys_event')
        .on(t.tenantId, t.eventId)
        .where(sql`${t.eventId} is not null`),
    ],
  );

  const auditeurSubjects = table(
    'auditeur_subjects',
    {
      tenantId: text('tenant_id').notNull(),
      subjectId: text('subject_id').notNull(),
      emailHmac: bytea('email_hmac').notNull(),
    },
    (t) => [
      primaryKey({
        name: 'auditeur_subjects_pkey',
        columns: [t.tenantId, t.subjectId, t.emailHmac],
      }),
      index('auditeur_subjects_email').on(t.tenantId, t.emailHmac),
    ],
  );

  const auditeurSubjectRefs = table(
    'auditeur_subject_refs',
    {
      tenantId: text('tenant_id').notNull(),
      eventId: text('event_id').notNull(),
      subjectId: text('subject_id').notNull(),
      role: text('role').notNull(),
    },
    (t) => [
      primaryKey({
        name: 'auditeur_subject_refs_pkey',
        columns: [t.tenantId, t.subjectId, t.eventId, t.role],
      }),
      index('auditeur_subject_refs_event').on(t.tenantId, t.eventId),
    ],
  );

  const auditeurIdempotency = table(
    'auditeur_idempotency',
    {
      tenantId: text('tenant_id').notNull(),
      idempotencyKey: text('idempotency_key').notNull(),
      eventId: text('event_id').notNull(),
      recordedAt: timestamptz('recorded_at').notNull(),
    },
    (t) => [
      primaryKey({ name: 'auditeur_idempotency_pkey', columns: [t.tenantId, t.idempotencyKey] }),
      index('auditeur_idempotency_event').on(t.tenantId, t.eventId),
    ],
  );

  const auditeurMeta = table(
    'auditeur_meta',
    {
      key: text('key').notNull(),
      value: text('value').notNull(),
    },
    (t) => [primaryKey({ name: 'auditeur_meta_pkey', columns: [t.key] })],
  );

  const auditeurCheckpoints = table(
    'auditeur_checkpoints',
    {
      tenantId: text('tenant_id').notNull(),
      sequence: bigint('sequence', { mode: 'number' }).notNull(),
      headHash: bytea('head_hash').notNull(),
      createdAt: timestamptz('created_at').notNull(),
      keyId: text('key_id').notNull(),
      signature: bytea('signature').notNull(),
    },
    (t) => [
      primaryKey({ name: 'auditeur_checkpoints_pkey', columns: [t.tenantId, t.sequence] }),
      index('auditeur_checkpoints_created').on(t.createdAt, t.tenantId, t.sequence),
    ],
  );

  const auditeurAnchorReceipts = table(
    'auditeur_anchor_receipts',
    {
      anchor: text('anchor').notNull(),
      tenantId: text('tenant_id').notNull(),
      sequence: bigint('sequence', { mode: 'number' }).notNull(),
      receipt: text('receipt'),
      publishedAt: timestamptz('published_at').notNull().default(MS_NOW),
      disagrees: boolean('disagrees').notNull().default(false),
    },
    (t) => [
      primaryKey({
        name: 'auditeur_anchor_receipts_pkey',
        columns: [t.anchor, t.tenantId, t.sequence],
      }),
      index('auditeur_anchor_receipts_disagrees')
        .on(t.anchor)
        .where(sql`${t.disagrees}`),
    ],
  );

  const auditeurHolds = table(
    'auditeur_holds',
    {
      tenantId: text('tenant_id').notNull(),
      holdId: text('hold_id').notNull(),
      subjectId: text('subject_id'),
      filter: jsonb('filter'),
      reason: text('reason').notNull(),
      placedBy: text('placed_by').notNull(),
      placedAt: timestamptz('placed_at').notNull().default(MS_NOW),
      releasedBy: text('released_by'),
      releasedAt: timestamptz('released_at'),
    },
    (t) => [
      primaryKey({ name: 'auditeur_holds_pkey', columns: [t.tenantId, t.holdId] }),
      check('auditeur_holds_released', sql`(${t.releasedBy} is null) = (${t.releasedAt} is null)`),
    ],
  );

  const auditeurPurges = table(
    'auditeur_purges',
    {
      tenantId: text('tenant_id').notNull(),
      purgeId: text('purge_id').notNull(),
      tier: text('tier').notNull(),
      before: timestamptz('before').notNull(),
      ranges: jsonb('ranges').notNull(),
      count: bigint('count', { mode: 'number' }).notNull(),
      createdAt: timestamptz('created_at').notNull(),
      keyId: text('key_id').notNull(),
      signature: bytea('signature').notNull(),
    },
    (t) => [primaryKey({ name: 'auditeur_purges_pkey', columns: [t.tenantId, t.purgeId] })],
  );

  const auditeurErasures = table(
    'auditeur_erasures',
    {
      tenantId: text('tenant_id').notNull(),
      eventId: text('event_id').notNull(),
      subjectId: text('subject_id').notNull(),
      requestRef: text('request_ref'),
      kidsDestroyed: jsonb('kids_destroyed').notNull(),
      entriesAffected: bigint('entries_affected', { mode: 'number' }).notNull(),
      erasedAt: timestamptz('erased_at').notNull().default(MS_NOW),
    },
    (t) => [primaryKey({ name: 'auditeur_erasures_pkey', columns: [t.tenantId, t.eventId] })],
  );

  const auditeurPurgeSteps = table(
    'auditeur_purge_steps',
    {
      tenantId: text('tenant_id').notNull(),
      purgeId: text('purge_id').notNull(),
      step: text('step').notNull(),
      doneAt: timestamptz('done_at').notNull().default(MS_NOW),
    },
    (t) => [
      primaryKey({ name: 'auditeur_purge_steps_pkey', columns: [t.tenantId, t.purgeId, t.step] }),
      check('auditeur_purge_steps_step', sql`${t.step} in ('deleted', 'cleaned')`),
    ],
  );

  const auditeurCertificates = table(
    'auditeur_certificates',
    {
      tenantId: text('tenant_id').notNull(),
      eventId: text('event_id').notNull(),
      payload: text('payload').notNull(),
      keyId: text('key_id').notNull(),
      signature: bytea('signature').notNull(),
    },
    (t) => [primaryKey({ name: 'auditeur_certificates_pkey', columns: [t.tenantId, t.eventId] })],
  );

  const auditeurStreams = table(
    'auditeur_streams',
    {
      tenantId: text('tenant_id').notNull(),
      streamId: text('stream_id').notNull(),
      destinationType: text('destination_type').notNull(),
      config: text('config').notNull(),
      filter: jsonb('filter'),
      pii: text('pii').notNull(),
      cursor: bigint('cursor', { mode: 'number' }).notNull(),
      status: text('status').notNull(),
      failures: integer('failures').notNull().default(0),
      lastError: text('last_error'),
      lastDeliveredAt: timestamptz('last_delivered_at'),
      nextAttemptAt: timestamptz('next_attempt_at'),
      createdAt: timestamptz('created_at').notNull().default(MS_NOW),
    },
    (t) => [
      primaryKey({ name: 'auditeur_streams_pkey', columns: [t.tenantId, t.streamId] }),
      check('auditeur_streams_pii', sql`${t.pii} in ('mask', 'decrypt')`),
      check('auditeur_streams_status', sql`${t.status} in ('active', 'paused', 'failing')`),
      index('auditeur_streams_due')
        .on(t.nextAttemptAt.asc().nullsFirst())
        .where(sql`${t.status} <> 'paused'`),
    ],
  );

  const auditeurAlertStates = table(
    'auditeur_alert_states',
    {
      tenantId: text('tenant_id').notNull(),
      ruleId: text('rule_id').notNull(),
      cursor: bigint('cursor', { mode: 'number' }).notNull(),
      lastFiredAt: timestamptz('last_fired_at'),
    },
    (t) => [primaryKey({ name: 'auditeur_alert_states_pkey', columns: [t.tenantId, t.ruleId] })],
  );

  const auditeurCoalesce = table(
    'auditeur_coalesce',
    {
      tenantId: text('tenant_id').notNull(),
      action: text('action').notNull(),
      keyHash: text('key_hash').notNull(),
      windowStart: timestamptz('window_start').notNull(),
      windowEnd: timestamptz('window_end').notNull(),
      after: integer('after').notNull(),
      count: bigint('count', { mode: 'number' }).notNull(),
      firstAt: timestamptz('first_at').notNull(),
      lastAt: timestamptz('last_at').notNull(),
    },
    (t) => [
      primaryKey({
        name: 'auditeur_coalesce_pkey',
        columns: [t.tenantId, t.action, t.keyHash, t.windowStart],
      }),
      index('auditeur_coalesce_end').on(t.windowEnd),
    ],
  );

  const auditeurIntake = table(
    'auditeur_intake',
    {
      tenantId: text('tenant_id').notNull(),
      id: text('id').notNull(),
      recordedAt: timestamptz('recorded_at').notNull().default(MS_NOW),
      entry: jsonb('entry').notNull(),
    },
    (t) => [
      primaryKey({ name: 'auditeur_intake_pkey', columns: [t.tenantId, t.id] }),
      index('auditeur_intake_order').on(t.recordedAt, t.tenantId, t.id),
    ],
  );

  return {
    ...(auditeurSchema === undefined ? {} : { auditeurSchema }),
    auditeurEvents,
    auditeurPending,
    auditeurSeals,
    auditeurChainHeads,
    auditeurKeys,
    auditeurSubjects,
    auditeurSubjectRefs,
    auditeurIdempotency,
    auditeurMeta,
    auditeurCheckpoints,
    auditeurAnchorReceipts,
    auditeurHolds,
    auditeurPurges,
    auditeurErasures,
    auditeurCertificates,
    auditeurPurgeSteps,
    auditeurStreams,
    auditeurAlertStates,
    auditeurCoalesce,
    auditeurIntake,
  };
}

const tables = auditeurTables();

export const auditeurEvents = tables.auditeurEvents;
export const auditeurPending = tables.auditeurPending;
export const auditeurSeals = tables.auditeurSeals;
export const auditeurChainHeads = tables.auditeurChainHeads;
export const auditeurKeys = tables.auditeurKeys;
export const auditeurSubjects = tables.auditeurSubjects;
export const auditeurSubjectRefs = tables.auditeurSubjectRefs;
export const auditeurIdempotency = tables.auditeurIdempotency;
export const auditeurMeta = tables.auditeurMeta;
export const auditeurCheckpoints = tables.auditeurCheckpoints;
export const auditeurAnchorReceipts = tables.auditeurAnchorReceipts;
export const auditeurHolds = tables.auditeurHolds;
export const auditeurPurges = tables.auditeurPurges;
export const auditeurErasures = tables.auditeurErasures;
export const auditeurCertificates = tables.auditeurCertificates;
export const auditeurPurgeSteps = tables.auditeurPurgeSteps;
export const auditeurStreams = tables.auditeurStreams;
export const auditeurAlertStates = tables.auditeurAlertStates;
export const auditeurCoalesce = tables.auditeurCoalesce;
export const auditeurIntake = tables.auditeurIntake;
