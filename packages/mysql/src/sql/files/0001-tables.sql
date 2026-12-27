-- Auditeur schema version 1: tables and indexes.
-- The body is the truth; the other columns of auditeur_events are copies used for searching.
-- Text compares byte by byte (utf8mb4_0900_bin), so two IDs that differ only in case stay apart.
-- An index holds at most 3072 bytes, which sets the column sizes: 191 characters for a tenant.
-- Times are UTC. DDL commits by itself in MySQL, so every statement can run again.

create table if not exists auditeur_events (
  tenant_id        varchar(191) not null,
  id               varchar(48)  not null,
  recorded_at      datetime(3)  not null default (utc_timestamp(3)),
  format           smallint     not null,
  body             longblob     not null,
  body_hash        varbinary(64) not null,
  action           varchar(255) not null,
  actor_type       varchar(32)  not null,
  actor_id         varchar(512),
  affected_user_id varchar(512),
  target_type      varchar(255),
  target_id        varchar(512),
  outcome          varchar(32)  not null,
  changed_fields   json         not null,
  request_id       varchar(512),
  call_id          varchar(512),
  agent_id         varchar(255),
  agent_name       varchar(255),
  country          varchar(2),
  occurred_at      datetime(3),
  idempotency_key  varchar(512),
  tier             varchar(255),
  -- When it happened, for the time filters and the order of a query.
  happened_at      datetime(3)  as (coalesce(occurred_at, recorded_at)) stored not null,
  primary key (tenant_id, id),
  key auditeur_events_recorded (tenant_id, recorded_at),
  key auditeur_events_time (tenant_id, happened_at),
  key auditeur_events_action (tenant_id, action, happened_at),
  key auditeur_events_actor (tenant_id, actor_id, happened_at),
  key auditeur_events_affected_user (tenant_id, affected_user_id, happened_at),
  key auditeur_events_target (tenant_id, target_type, happened_at),
  key auditeur_events_target_id (tenant_id, target_id, happened_at),
  key auditeur_events_request (tenant_id, request_id),
  key auditeur_events_call (tenant_id, call_id),
  key auditeur_events_agent_id (tenant_id, agent_id, happened_at),
  key auditeur_events_agent_name (tenant_id, agent_name, happened_at)
) {{options}};
--> statement-breakpoint

-- The sealer's queue: written with each entry, deleted when the entry is sealed.
create table if not exists auditeur_pending (
  tenant_id   varchar(191) not null,
  id          varchar(48)  not null,
  recorded_at datetime(3)  not null,
  primary key (tenant_id, id),
  key auditeur_pending_order (tenant_id, recorded_at)
) {{options}};
--> statement-breakpoint

-- One row per sealed entry. The primary key makes a fork in the chain impossible.
create table if not exists auditeur_seals (
  tenant_id varchar(191)  not null,
  sequence  bigint        not null,
  event_id  varchar(48)   not null,
  prev_hash varbinary(64),
  hash      varbinary(64) not null,
  sealed_at datetime(3)   not null default (utc_timestamp(3)),
  primary key (tenant_id, sequence),
  unique key auditeur_seals_event (tenant_id, event_id),
  constraint auditeur_seals_link check (sequence >= 1 and (sequence = 1) = (prev_hash is null))
) {{options}};
--> statement-breakpoint

-- One row per tenant: the last seal, and the lock sealers take.
create table if not exists auditeur_chain_heads (
  tenant_id varchar(191) not null,
  sequence  bigint       not null,
  hash      varbinary(64),
  primary key (tenant_id),
  constraint auditeur_chain_heads_hash check ((sequence = 0) = (hash is null))
) {{options}};
--> statement-breakpoint

-- Data keys, wrapped with the KEK. Destroying a key (erasure) sets wrapped to null.
create table if not exists auditeur_keys (
  tenant_id    varchar(191) not null,
  kid          varchar(64)  not null,
  scope        varchar(16)  not null,
  subject_id   varchar(512),
  -- The entry an entry key is for: redaction and purge find it here.
  event_id     varchar(48),
  kek_id       varchar(255) not null,
  wrapped      varbinary(255),
  created_at   datetime(6)  not null default (utc_timestamp(6)),
  destroyed_at datetime(6),
  -- One live key per person, and one per tenant scope: the unique key below skips nulls.
  live_slot    varchar(520) as (
    case
      when destroyed_at is not null or scope = 'entry' then null
      when scope = 'subject' then concat('s:', subject_id)
      else concat('t:', scope)
    end
  ) stored,
  primary key (tenant_id, kid),
  unique key auditeur_keys_live (tenant_id, live_slot),
  key auditeur_keys_subject (tenant_id, subject_id),
  key auditeur_keys_event (tenant_id, event_id),
  constraint auditeur_keys_scope check (scope in ('subject', 'entry', 'secret-hmac', 'index', 'config')),
  constraint auditeur_keys_subject check ((scope = 'subject') = (subject_id is not null)),
  constraint auditeur_keys_destroyed check ((wrapped is null) = (destroyed_at is not null))
) {{options}};
--> statement-breakpoint

-- Finds a person by email without storing the email: HMAC(tenant index key, normalized email).
create table if not exists auditeur_subjects (
  tenant_id  varchar(191)  not null,
  subject_id varchar(512)  not null,
  email_hmac varbinary(64) not null,
  primary key (tenant_id, subject_id, email_hmac),
  key auditeur_subjects_email (tenant_id, email_hmac)
) {{options}};
--> statement-breakpoint

-- Every person an entry mentions, and how: for subject export and erasure. A role can be a
-- long path into the entry, so the primary key has its hash.
create table if not exists auditeur_subject_refs (
  tenant_id  varchar(191) not null,
  event_id   varchar(48)  not null,
  subject_id varchar(512) not null,
  role       text         not null,
  role_hash  binary(16)   as (unhex(left(sha2(role, 256), 32))) stored not null,
  primary key (tenant_id, subject_id, event_id, role_hash),
  key auditeur_subject_refs_event (tenant_id, event_id)
) {{options}};
--> statement-breakpoint

create table if not exists auditeur_idempotency (
  tenant_id       varchar(191) not null,
  idempotency_key varchar(512) not null,
  event_id        varchar(48)  not null,
  recorded_at     datetime(3)  not null,
  primary key (tenant_id, idempotency_key),
  key auditeur_idempotency_event (tenant_id, event_id)
) {{options}};
--> statement-breakpoint

-- The schema version, and when logging started.
create table if not exists auditeur_meta (
  `key` varchar(64)  not null,
  value varchar(255) not null,
  primary key (`key`)
) {{options}};
--> statement-breakpoint

-- Signed statements that a tenant's chain had head_hash at sequence. Insert-only.
create table if not exists auditeur_checkpoints (
  tenant_id  varchar(191)   not null,
  sequence   bigint         not null,
  head_hash  varbinary(64)  not null,
  created_at datetime(3)    not null,
  key_id     varchar(255)   not null,
  signature  varbinary(512) not null,
  primary key (tenant_id, sequence),
  key auditeur_checkpoints_created (created_at, tenant_id, sequence)
) {{options}};
--> statement-breakpoint

-- Which anchor holds a copy of which checkpoint. Insert-only.
create table if not exists auditeur_anchor_receipts (
  anchor       varchar(255) not null,
  tenant_id    varchar(191) not null,
  sequence     bigint       not null,
  receipt      longtext,
  published_at datetime(3)  not null default (utc_timestamp(3)),
  -- The anchor already held a different copy, from before a restore or a change.
  disagrees    boolean      not null default false,
  primary key (anchor, tenant_id, sequence),
  key auditeur_anchor_receipts_disagrees (anchor, disagrees)
) {{options}};
--> statement-breakpoint

-- Legal holds. While released_at is null, erase, redact and purge leave what a hold covers alone.
create table if not exists auditeur_holds (
  tenant_id   varchar(191) not null,
  hold_id     varchar(64)  not null,
  subject_id  varchar(512),
  filter      json,
  reason      longtext     not null,
  placed_by   varchar(512) not null,
  placed_at   datetime(3)  not null default (utc_timestamp(3)),
  released_by varchar(512),
  released_at datetime(3),
  primary key (tenant_id, hold_id),
  constraint auditeur_holds_released check ((released_by is null) = (released_at is null))
) {{options}};
--> statement-breakpoint

-- Signed records of what each purge deleted. Insert-only.
create table if not exists auditeur_purges (
  tenant_id  varchar(191)   not null,
  purge_id   varchar(64)    not null,
  tier       varchar(255)   not null,
  `before`   datetime(3)    not null,
  ranges     json           not null,
  count      bigint         not null,
  created_at datetime(3)    not null,
  key_id     varchar(255)   not null,
  signature  varbinary(512) not null,
  -- The first and last sequence of the ranges: the delete trigger reads them for each entry.
  first_sequence bigint as (cast(json_extract(ranges, '$[0][0]') as signed)) stored,
  last_sequence  bigint as (cast(json_extract(ranges, '$[last][1]') as signed)) stored,
  primary key (tenant_id, purge_id),
  key auditeur_purges_last (tenant_id, last_sequence)
) {{options}};
--> statement-breakpoint

-- The steps of each purge that are done. `deleted`: the entries the record lists are deleted;
-- only then may `cleaned` follow: subject references and keys are cleaned up. Insert-only.
create table if not exists auditeur_purge_steps (
  tenant_id varchar(191) not null,
  purge_id  varchar(64)  not null,
  step      varchar(16)  not null,
  done_at   datetime(3)  not null default (utc_timestamp(3)),
  primary key (tenant_id, purge_id, step),
  constraint auditeur_purge_steps_step check (step in ('deleted', 'cleaned'))
) {{options}};
--> statement-breakpoint

-- Each tenant's log streams: where its sealed entries go, and how far each has got. `config`
-- holds the destination's settings, encrypted with the tenant's `config` key.
create table if not exists auditeur_streams (
  tenant_id         varchar(191) not null,
  stream_id         varchar(255) not null,
  destination_type  varchar(255) not null,
  config            longtext     not null,
  filter            json,
  pii               varchar(16)  not null,
  `cursor`          bigint       not null,
  status            varchar(16)  not null,
  failures          int          not null default 0,
  last_error        longtext,
  last_delivered_at datetime(3),
  next_attempt_at   datetime(3),
  created_at        datetime(3)  not null default (utc_timestamp(3)),
  primary key (tenant_id, stream_id),
  key auditeur_streams_due (next_attempt_at),
  constraint auditeur_streams_pii check (pii in ('mask', 'decrypt')),
  constraint auditeur_streams_status check (status in ('active', 'paused', 'failing'))
) {{options}};
--> statement-breakpoint

-- Where each alert rule has got in each tenant's chain.
create table if not exists auditeur_alert_states (
  tenant_id     varchar(191) not null,
  rule_id       varchar(255) not null,
  `cursor`      bigint       not null,
  last_fired_at datetime(3),
  primary key (tenant_id, rule_id)
) {{options}};
--> statement-breakpoint

-- Coalescing windows: how many entries of one event and key came in each window. A row lives
-- until the window ends and its summary entry is written.
create table if not exists auditeur_coalesce (
  tenant_id    varchar(191) not null,
  action       varchar(255) not null,
  key_hash     varchar(255) not null,
  window_start datetime(3)  not null,
  window_end   datetime(3)  not null,
  -- The event's coalesce.after when the window opened: the summary needs no event definition.
  after        int          not null,
  count        bigint       not null,
  first_at     datetime(3)  not null,
  last_at      datetime(3)  not null,
  primary key (tenant_id, action, key_hash, window_start),
  key auditeur_coalesce_end (window_end)
) {{options}};
--> statement-breakpoint

-- The outbox, with split storage: entries written in the app's transaction, waiting to be
-- copied to the database where the log lives.
create table if not exists auditeur_intake (
  tenant_id   varchar(191) not null,
  id          varchar(48)  not null,
  recorded_at datetime(3)  not null default (utc_timestamp(3)),
  entry       json         not null,
  primary key (tenant_id, id),
  key auditeur_intake_order (recorded_at, tenant_id, id)
) {{options}};
--> statement-breakpoint

-- What each erasure did, for its certificate. Insert-only.
create table if not exists auditeur_erasures (
  tenant_id        varchar(191) not null,
  event_id         varchar(48)  not null,
  subject_id       varchar(512) not null,
  request_ref      longtext,
  kids_destroyed   json         not null,
  entries_affected bigint       not null,
  erased_at        datetime(3)  not null default (utc_timestamp(3)),
  primary key (tenant_id, event_id),
  key auditeur_erasures_subject (tenant_id, subject_id)
) {{options}};
--> statement-breakpoint

-- Erasure certificates the sealer signed. Insert-only.
create table if not exists auditeur_certificates (
  tenant_id varchar(191)   not null,
  event_id  varchar(48)    not null,
  payload   longtext       not null,
  key_id    varchar(255)   not null,
  signature varbinary(512) not null,
  primary key (tenant_id, event_id)
) {{options}};
--> statement-breakpoint

-- Locks held until a transaction ends, which MySQL has no function for: a transaction locks the
-- row its tenant hashes to. The rows are never written again.
create table if not exists auditeur_locks (
  kind varchar(16) not null,
  slot int         not null,
  primary key (kind, slot)
) {{options}};
--> statement-breakpoint
insert ignore into auditeur_locks (kind, slot)
with digits (d) as (
  select 0 union all select 1 union all select 2 union all select 3
  union all select 4 union all select 5 union all select 6 union all select 7
)
select k.kind, a.d * 64 + b.d * 8 + c.d
from (select 'keys' as kind union all select 'lifecycle' union all select 'forward') k
cross join digits a cross join digits b cross join digits c;
