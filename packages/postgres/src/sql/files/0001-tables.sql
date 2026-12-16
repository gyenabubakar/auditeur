-- Auditeur schema version 1: tables and indexes.
-- The body is the truth; the other columns of auditeur_events are copies used for searching.
-- `--> statement-breakpoint` ends each statement, as drizzle-kit marks them, so a driver that
-- runs one statement at a time can run this file.

create table {{events}} (
  tenant_id        text        not null,
  recorded_at      timestamptz not null default date_trunc('milliseconds', clock_timestamp()),
  id               text        not null,
  format           smallint    not null,
  body             bytea       not null,
  body_hash        bytea       not null,
  action           text        not null,
  actor_type       text        not null,
  actor_id         text,
  affected_user_id text,
  target_type      text,
  target_id        text,
  outcome          text        not null,
  changed_fields   text[]      not null default '{}',
  request_id       text,
  call_id          text,
  agent_id         text,
  agent_name       text,
  country          char(2),
  occurred_at      timestamptz,
  idempotency_key  text,
  tier             text,
  constraint auditeur_events_pkey primary key (tenant_id, recorded_at, id)
){{partition_by}};
--> statement-breakpoint
create {{unique}}index auditeur_events_id on {{events}} (tenant_id, id);
--> statement-breakpoint
create index auditeur_events_time on {{events}} (tenant_id, (coalesce(occurred_at, recorded_at)) desc, id desc);
--> statement-breakpoint
-- Each search key with the time, so "this action (or actor, user, target), newest first" reads
-- only the rows it returns, however rare the value.
create index auditeur_events_action on {{events}} (tenant_id, action text_pattern_ops, (coalesce(occurred_at, recorded_at)) desc, id desc);
--> statement-breakpoint
create index auditeur_events_actor on {{events}} (tenant_id, actor_id, (coalesce(occurred_at, recorded_at)) desc, id desc) where actor_id is not null;
--> statement-breakpoint
create index auditeur_events_affected_user on {{events}} (tenant_id, affected_user_id, (coalesce(occurred_at, recorded_at)) desc, id desc) where affected_user_id is not null;
--> statement-breakpoint
create index auditeur_events_target on {{events}} (tenant_id, target_type, target_id) where target_type is not null;
--> statement-breakpoint
create index auditeur_events_target_id on {{events}} (tenant_id, target_id, (coalesce(occurred_at, recorded_at)) desc, id desc) where target_id is not null;
--> statement-breakpoint
create index auditeur_events_request on {{events}} (tenant_id, request_id) where request_id is not null;
--> statement-breakpoint
create index auditeur_events_call on {{events}} (tenant_id, call_id) where call_id is not null;
--> statement-breakpoint
create index auditeur_events_agent_id on {{events}} (tenant_id, agent_id, (coalesce(occurred_at, recorded_at)) desc, id desc) where agent_id is not null;
--> statement-breakpoint
create index auditeur_events_agent_name on {{events}} (tenant_id, agent_name, (coalesce(occurred_at, recorded_at)) desc, id desc) where agent_name is not null;
--> statement-breakpoint
create index auditeur_events_changed_fields on {{events}} using gin (changed_fields);
--> statement-breakpoint

-- The sealer's queue: written with each entry, deleted when the entry is sealed.
create table {{pending}} (
  tenant_id   text        not null,
  id          text        not null,
  recorded_at timestamptz not null,
  constraint auditeur_pending_pkey primary key (tenant_id, id)
);
--> statement-breakpoint
create index auditeur_pending_order on {{pending}} (tenant_id, recorded_at, id);
--> statement-breakpoint

-- One row per sealed entry. The primary key makes a fork in the chain impossible.
create table {{seals}} (
  tenant_id text        not null,
  sequence  bigint      not null,
  event_id  text        not null,
  prev_hash bytea,
  hash      bytea       not null,
  sealed_at timestamptz not null default date_trunc('milliseconds', clock_timestamp()),
  constraint auditeur_seals_pkey primary key (tenant_id, sequence),
  constraint auditeur_seals_event unique (tenant_id, event_id),
  constraint auditeur_seals_link check (sequence >= 1 and (sequence = 1) = (prev_hash is null))
);
--> statement-breakpoint

-- One row per tenant: the last seal, and the lock sealers take.
create table {{heads}} (
  tenant_id text   not null,
  sequence  bigint not null,
  hash      bytea,
  constraint auditeur_chain_heads_pkey primary key (tenant_id),
  constraint auditeur_chain_heads_hash check ((sequence = 0) = (hash is null))
);
--> statement-breakpoint

-- Data keys, wrapped with the KEK. Destroying a key (erasure) sets wrapped to null.
create table {{keys}} (
  tenant_id    text        not null,
  kid          text        not null,
  scope        text        not null,
  subject_id   text,
  -- The entry an entry key is for: redaction and purge find it here.
  event_id     text,
  kek_id       text        not null,
  wrapped      bytea,
  created_at   timestamptz not null default clock_timestamp(),
  destroyed_at timestamptz,
  constraint auditeur_keys_pkey primary key (tenant_id, kid),
  constraint auditeur_keys_scope check (scope in ('subject', 'entry', 'secret-hmac', 'index', 'config')),
  constraint auditeur_keys_subject check ((scope = 'subject') = (subject_id is not null)),
  constraint auditeur_keys_destroyed check ((wrapped is null) = (destroyed_at is not null))
);
--> statement-breakpoint
create unique index auditeur_keys_one_per_subject on {{keys}} (tenant_id, subject_id) where scope = 'subject' and destroyed_at is null;
--> statement-breakpoint
create unique index auditeur_keys_one_per_tenant on {{keys}} (tenant_id, scope) where scope in ('secret-hmac', 'index', 'config') and destroyed_at is null;
--> statement-breakpoint
create index auditeur_keys_subject on {{keys}} (tenant_id, subject_id) where subject_id is not null;
--> statement-breakpoint
create index auditeur_keys_event on {{keys}} (tenant_id, event_id) where event_id is not null;
--> statement-breakpoint

-- Finds a person by email without storing the email: HMAC(tenant index key, normalized email).
create table {{subjects}} (
  tenant_id  text  not null,
  subject_id text  not null,
  email_hmac bytea not null,
  constraint auditeur_subjects_pkey primary key (tenant_id, subject_id, email_hmac)
);
--> statement-breakpoint
create index auditeur_subjects_email on {{subjects}} (tenant_id, email_hmac);
--> statement-breakpoint

-- Every person an entry mentions, and how: for subject export and erasure.
create table {{subject_refs}} (
  tenant_id  text not null,
  event_id   text not null,
  subject_id text not null,
  role       text not null,
  constraint auditeur_subject_refs_pkey primary key (tenant_id, subject_id, event_id, role)
);
--> statement-breakpoint
create index auditeur_subject_refs_event on {{subject_refs}} (tenant_id, event_id);
--> statement-breakpoint

-- Idempotency keys, in their own table so they stay unique when entries are partitioned.
create table {{idempotency}} (
  tenant_id       text        not null,
  idempotency_key text        not null,
  event_id        text        not null,
  recorded_at     timestamptz not null,
  constraint auditeur_idempotency_pkey primary key (tenant_id, idempotency_key)
);
--> statement-breakpoint
create index auditeur_idempotency_event on {{idempotency}} (tenant_id, event_id);
--> statement-breakpoint

-- The schema version, and when logging started.
create table {{meta}} (
  key   text not null,
  value text not null,
  constraint auditeur_meta_pkey primary key (key)
);
--> statement-breakpoint

-- Signed statements that a tenant's chain had head_hash at sequence. Insert-only.
create table {{checkpoints}} (
  tenant_id  text        not null,
  sequence   bigint      not null,
  head_hash  bytea       not null,
  created_at timestamptz not null,
  key_id     text        not null,
  signature  bytea       not null,
  constraint auditeur_checkpoints_pkey primary key (tenant_id, sequence)
);
--> statement-breakpoint
create index auditeur_checkpoints_created on {{checkpoints}} (created_at, tenant_id, sequence);
--> statement-breakpoint

-- Which anchor holds a copy of which checkpoint. Insert-only.
create table {{receipts}} (
  anchor       text        not null,
  tenant_id    text        not null,
  sequence     bigint      not null,
  receipt      text,
  published_at timestamptz not null default date_trunc('milliseconds', clock_timestamp()),
  -- The anchor already held a different copy, from before a restore or a change.
  disagrees    boolean     not null default false,
  constraint auditeur_anchor_receipts_pkey primary key (anchor, tenant_id, sequence)
);
--> statement-breakpoint
create index auditeur_anchor_receipts_disagrees on {{receipts}} (anchor) where disagrees;
--> statement-breakpoint

-- Legal holds. While released_at is null, erase, redact and purge leave what a hold covers alone.
create table {{holds}} (
  tenant_id   text        not null,
  hold_id     text        not null,
  subject_id  text,
  filter      jsonb,
  reason      text        not null,
  placed_by   text        not null,
  placed_at   timestamptz not null default date_trunc('milliseconds', clock_timestamp()),
  released_by text,
  released_at timestamptz,
  constraint auditeur_holds_pkey primary key (tenant_id, hold_id),
  constraint auditeur_holds_released check ((released_by is null) = (released_at is null))
);
--> statement-breakpoint

-- Signed records of what each purge deleted. Insert-only.
create table {{purges}} (
  tenant_id  text        not null,
  purge_id   text        not null,
  tier       text        not null,
  before     timestamptz not null,
  ranges     jsonb       not null,
  count      bigint      not null,
  created_at timestamptz not null,
  key_id     text        not null,
  signature  bytea       not null,
  constraint auditeur_purges_pkey primary key (tenant_id, purge_id)
);
--> statement-breakpoint

-- The steps of each purge that are done. `deleted`: the entries the record lists are deleted or
-- dropped (or kept on purpose, when a hold came first); only then may `cleaned` follow:
-- subject references and keys are cleaned up. Insert-only.
create table {{purge_steps}} (
  tenant_id text        not null,
  purge_id  text        not null,
  step      text        not null,
  done_at   timestamptz not null default date_trunc('milliseconds', clock_timestamp()),
  constraint auditeur_purge_steps_pkey primary key (tenant_id, purge_id, step),
  constraint auditeur_purge_steps_step check (step in ('deleted', 'cleaned'))
);
--> statement-breakpoint

-- Each tenant's log streams: where its sealed entries go, and how far each has got. `config`
-- holds the destination's settings, encrypted with the tenant's `config` key.
create table {{streams}} (
  tenant_id         text        not null,
  stream_id         text        not null,
  destination_type  text        not null,
  config            text        not null,
  filter            jsonb,
  pii               text        not null,
  cursor            bigint      not null,
  status            text        not null,
  failures          integer     not null default 0,
  last_error        text,
  last_delivered_at timestamptz,
  next_attempt_at   timestamptz,
  created_at        timestamptz not null default date_trunc('milliseconds', clock_timestamp()),
  constraint auditeur_streams_pkey primary key (tenant_id, stream_id),
  constraint auditeur_streams_pii check (pii in ('mask', 'decrypt')),
  constraint auditeur_streams_status check (status in ('active', 'paused', 'failing'))
);
--> statement-breakpoint
create index auditeur_streams_due on {{streams}} (next_attempt_at nulls first) where status <> 'paused';
--> statement-breakpoint

-- Where each alert rule has got in each tenant's chain.
create table {{alert_states}} (
  tenant_id     text        not null,
  rule_id       text        not null,
  cursor        bigint      not null,
  last_fired_at timestamptz,
  constraint auditeur_alert_states_pkey primary key (tenant_id, rule_id)
);
--> statement-breakpoint

-- Coalescing windows: how many entries of one event and key came in each window. A row lives
-- until the window ends and its summary entry is written.
create table {{coalesce}} (
  tenant_id    text        not null,
  action       text        not null,
  key_hash     text        not null,
  window_start timestamptz not null,
  window_end   timestamptz not null,
  -- The event's coalesce.after when the window opened: the summary needs no event definition.
  after        integer     not null,
  count        bigint      not null,
  first_at     timestamptz not null,
  last_at      timestamptz not null,
  constraint auditeur_coalesce_pkey primary key (tenant_id, action, key_hash, window_start)
);
--> statement-breakpoint
create index auditeur_coalesce_end on {{coalesce}} (window_end);
--> statement-breakpoint

-- The outbox, with split storage: entries written in the app's transaction, waiting to be
-- copied to the database where the log lives.
create table {{intake}} (
  tenant_id   text        not null,
  id          text        not null,
  recorded_at timestamptz not null default date_trunc('milliseconds', clock_timestamp()),
  entry       jsonb       not null,
  constraint auditeur_intake_pkey primary key (tenant_id, id)
);
--> statement-breakpoint
create index auditeur_intake_order on {{intake}} (recorded_at, tenant_id, id);
--> statement-breakpoint

-- What each erasure did, for its certificate. Insert-only.
create table {{erasures}} (
  tenant_id        text        not null,
  event_id         text        not null,
  subject_id       text        not null,
  request_ref      text,
  kids_destroyed   jsonb       not null,
  entries_affected bigint      not null,
  erased_at        timestamptz not null default date_trunc('milliseconds', clock_timestamp()),
  constraint auditeur_erasures_pkey primary key (tenant_id, event_id)
);
--> statement-breakpoint

-- Erasure certificates the sealer signed. Insert-only.
create table {{certificates}} (
  tenant_id text  not null,
  event_id  text  not null,
  payload   text  not null,
  key_id    text  not null,
  signature bytea not null,
  constraint auditeur_certificates_pkey primary key (tenant_id, event_id)
);
--> statement-breakpoint
