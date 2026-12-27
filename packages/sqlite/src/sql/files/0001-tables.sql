-- Auditeur schema version 1: tables and indexes.
-- The body is the truth; the other columns of auditeur_events are copies used for searching.
-- Times are UTC texts such as 2026-01-31T10:00:00.000Z, which sort in time order. Hashes are hex,
-- wrapped keys and signatures base64: SQLite has no function to read base64 with.

create table if not exists auditeur_events (
  tenant_id        text    not null,
  id               text    not null,
  recorded_at      text    not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  format           integer not null,
  body             blob    not null,
  body_hash        text    not null,
  action           text    not null,
  actor_type       text    not null,
  actor_id         text,
  affected_user_id text,
  target_type      text,
  target_id        text,
  outcome          text    not null,
  changed_fields   text    not null check (json_valid(changed_fields)),
  request_id       text,
  call_id          text,
  agent_id         text,
  agent_name       text,
  country          text,
  occurred_at      text,
  idempotency_key  text,
  tier             text,
  -- When it happened, for the time filters and the order of a query.
  happened_at      text    not null generated always as (coalesce(occurred_at, recorded_at)) stored,
  primary key (tenant_id, id)
) strict;
--> statement-breakpoint
create index if not exists auditeur_events_recorded on auditeur_events (tenant_id, recorded_at, id);
--> statement-breakpoint
create index if not exists auditeur_events_time on auditeur_events (tenant_id, happened_at, id);
--> statement-breakpoint
create index if not exists auditeur_events_action on auditeur_events (tenant_id, action, happened_at, id);
--> statement-breakpoint
create index if not exists auditeur_events_actor on auditeur_events (tenant_id, actor_id, happened_at, id);
--> statement-breakpoint
create index if not exists auditeur_events_affected_user on auditeur_events (tenant_id, affected_user_id, happened_at, id)
  where affected_user_id is not null;
--> statement-breakpoint
create index if not exists auditeur_events_target on auditeur_events (tenant_id, target_type, happened_at, id)
  where target_type is not null;
--> statement-breakpoint
create index if not exists auditeur_events_target_id on auditeur_events (tenant_id, target_id, happened_at, id)
  where target_id is not null;
--> statement-breakpoint
create index if not exists auditeur_events_request on auditeur_events (tenant_id, request_id)
  where request_id is not null;
--> statement-breakpoint
create index if not exists auditeur_events_call on auditeur_events (tenant_id, call_id)
  where call_id is not null;
--> statement-breakpoint
create index if not exists auditeur_events_agent_id on auditeur_events (tenant_id, agent_id, happened_at, id)
  where agent_id is not null;
--> statement-breakpoint
create index if not exists auditeur_events_agent_name on auditeur_events (tenant_id, agent_name, happened_at, id)
  where agent_name is not null;
--> statement-breakpoint

-- The sealer's queue: written with each entry, deleted when the entry is sealed.
create table if not exists auditeur_pending (
  tenant_id   text not null,
  id          text not null,
  recorded_at text not null,
  primary key (tenant_id, id)
) strict;
--> statement-breakpoint
create index if not exists auditeur_pending_order on auditeur_pending (tenant_id, recorded_at, id);
--> statement-breakpoint

-- One row per sealed entry. The primary key makes a fork in the chain impossible.
create table if not exists auditeur_seals (
  tenant_id text    not null,
  sequence  integer not null,
  event_id  text    not null,
  prev_hash text,
  hash      text    not null,
  sealed_at text    not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  primary key (tenant_id, sequence),
  unique (tenant_id, event_id),
  check (sequence >= 1 and (sequence = 1) = (prev_hash is null))
) strict;
--> statement-breakpoint

-- One row per tenant: the last seal.
create table if not exists auditeur_chain_heads (
  tenant_id text    not null primary key,
  sequence  integer not null,
  hash      text,
  check ((sequence = 0) = (hash is null))
) strict;
--> statement-breakpoint

-- Data keys, wrapped with the KEK. Destroying a key (erasure) sets wrapped to null.
create table if not exists auditeur_keys (
  tenant_id    text not null,
  kid          text not null,
  scope        text not null check (scope in ('subject', 'entry', 'secret-hmac', 'index', 'config')),
  subject_id   text,
  -- The entry an entry key is for: redaction and purge find it here.
  event_id     text,
  kek_id       text not null,
  wrapped      text,
  created_at   text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  destroyed_at text,
  primary key (tenant_id, kid),
  check ((scope = 'subject') = (subject_id is not null)),
  check ((wrapped is null) = (destroyed_at is not null))
) strict;
--> statement-breakpoint
-- One live key per person, and one per tenant scope.
create unique index if not exists auditeur_keys_live_subject on auditeur_keys (tenant_id, subject_id)
  where scope = 'subject' and destroyed_at is null;
--> statement-breakpoint
create unique index if not exists auditeur_keys_live_scope on auditeur_keys (tenant_id, scope)
  where scope not in ('subject', 'entry') and destroyed_at is null;
--> statement-breakpoint
create index if not exists auditeur_keys_subject on auditeur_keys (tenant_id, subject_id)
  where subject_id is not null;
--> statement-breakpoint
create index if not exists auditeur_keys_event on auditeur_keys (tenant_id, event_id)
  where event_id is not null;
--> statement-breakpoint

-- Finds a person by email without storing the email: HMAC(tenant index key, normalized email).
create table if not exists auditeur_subjects (
  tenant_id  text not null,
  subject_id text not null,
  email_hmac text not null,
  primary key (tenant_id, subject_id, email_hmac)
) strict;
--> statement-breakpoint
create index if not exists auditeur_subjects_email on auditeur_subjects (tenant_id, email_hmac);
--> statement-breakpoint

-- Every person an entry mentions, and how: for subject export and erasure.
create table if not exists auditeur_subject_refs (
  tenant_id  text not null,
  event_id   text not null,
  subject_id text not null,
  role       text not null,
  primary key (tenant_id, subject_id, event_id, role)
) strict;
--> statement-breakpoint
create index if not exists auditeur_subject_refs_event on auditeur_subject_refs (tenant_id, event_id);
--> statement-breakpoint

create table if not exists auditeur_idempotency (
  tenant_id       text not null,
  idempotency_key text not null,
  event_id        text not null,
  recorded_at     text not null,
  primary key (tenant_id, idempotency_key)
) strict;
--> statement-breakpoint
create index if not exists auditeur_idempotency_event on auditeur_idempotency (tenant_id, event_id);
--> statement-breakpoint

-- The schema version, and when logging started.
create table if not exists auditeur_meta (
  key   text not null primary key,
  value text not null
) strict;
--> statement-breakpoint

-- Signed statements that a tenant's chain had head_hash at sequence. Insert-only.
create table if not exists auditeur_checkpoints (
  tenant_id  text    not null,
  sequence   integer not null,
  head_hash  text    not null,
  created_at text    not null,
  key_id     text    not null,
  signature  text    not null,
  primary key (tenant_id, sequence)
) strict;
--> statement-breakpoint
create index if not exists auditeur_checkpoints_created on auditeur_checkpoints (created_at, tenant_id, sequence);
--> statement-breakpoint

-- Which anchor holds a copy of which checkpoint. Insert-only.
create table if not exists auditeur_anchor_receipts (
  anchor       text    not null,
  tenant_id    text    not null,
  sequence     integer not null,
  receipt      text,
  published_at text    not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  -- 1 when the anchor already held a different copy, from before a restore or a change.
  disagrees    integer not null default 0,
  primary key (anchor, tenant_id, sequence)
) strict;
--> statement-breakpoint

-- Legal holds. While released_at is null, erase, redact and purge leave what a hold covers alone.
create table if not exists auditeur_holds (
  tenant_id   text not null,
  hold_id     text not null,
  subject_id  text,
  filter      text,
  reason      text not null,
  placed_by   text not null,
  placed_at   text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  released_by text,
  released_at text,
  primary key (tenant_id, hold_id),
  check ((released_by is null) = (released_at is null))
) strict;
--> statement-breakpoint

-- Signed records of what each purge deleted. Insert-only.
create table if not exists auditeur_purges (
  tenant_id  text    not null,
  purge_id   text    not null,
  tier       text    not null,
  before     text    not null,
  ranges     text    not null check (json_valid(ranges)),
  count      integer not null,
  created_at text    not null,
  key_id     text    not null,
  signature  text    not null,
  -- The first and last sequence of the ranges: the delete trigger reads them for each entry.
  first_sequence integer generated always as (ranges ->> '$[0][0]') stored,
  last_sequence  integer generated always as (ranges ->> '$[#-1][1]') stored,
  primary key (tenant_id, purge_id)
) strict;
--> statement-breakpoint
create index if not exists auditeur_purges_last on auditeur_purges (tenant_id, last_sequence);
--> statement-breakpoint

-- The steps of each purge that are done. `deleted`: the entries the record lists are deleted;
-- only then may `cleaned` follow: subject references and keys are cleaned up. Insert-only.
create table if not exists auditeur_purge_steps (
  tenant_id text not null,
  purge_id  text not null,
  step      text not null check (step in ('deleted', 'cleaned')),
  done_at   text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  primary key (tenant_id, purge_id, step)
) strict;
--> statement-breakpoint

-- Each tenant's log streams: where its sealed entries go, and how far each has got. `config`
-- holds the destination's settings, encrypted with the tenant's `config` key.
create table if not exists auditeur_streams (
  tenant_id         text    not null,
  stream_id         text    not null,
  destination_type  text    not null,
  config            text    not null,
  filter            text,
  pii               text    not null check (pii in ('mask', 'decrypt')),
  cursor            integer not null,
  status            text    not null check (status in ('active', 'paused', 'failing')),
  failures          integer not null default 0,
  last_error        text,
  last_delivered_at text,
  next_attempt_at   text,
  created_at        text    not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  primary key (tenant_id, stream_id)
) strict;
--> statement-breakpoint

-- Where each alert rule has got in each tenant's chain.
create table if not exists auditeur_alert_states (
  tenant_id     text    not null,
  rule_id       text    not null,
  cursor        integer not null,
  last_fired_at text,
  primary key (tenant_id, rule_id)
) strict;
--> statement-breakpoint

-- Coalescing windows: how many entries of one event and key came in each window. A row lives
-- until the window ends and its summary entry is written.
create table if not exists auditeur_coalesce (
  tenant_id    text    not null,
  action       text    not null,
  key_hash     text    not null,
  window_start text    not null,
  window_end   text    not null,
  -- The event's coalesce.after when the window opened: the summary needs no event definition.
  after        integer not null,
  count        integer not null,
  first_at     text    not null,
  last_at      text    not null,
  primary key (tenant_id, action, key_hash, window_start)
) strict;
--> statement-breakpoint
create index if not exists auditeur_coalesce_end on auditeur_coalesce (window_end);
--> statement-breakpoint

-- The outbox, with split storage: entries written in the app's transaction, waiting to be
-- copied to the database where the log lives.
create table if not exists auditeur_intake (
  tenant_id   text not null,
  id          text not null,
  recorded_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  entry       text not null check (json_valid(entry)),
  primary key (tenant_id, id)
) strict;
--> statement-breakpoint
create index if not exists auditeur_intake_order on auditeur_intake (recorded_at, tenant_id, id);
--> statement-breakpoint

-- What each erasure did, for its certificate. Insert-only.
create table if not exists auditeur_erasures (
  tenant_id        text    not null,
  event_id         text    not null,
  subject_id       text    not null,
  request_ref      text,
  kids_destroyed   text    not null check (json_valid(kids_destroyed)),
  entries_affected integer not null,
  erased_at        text    not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  primary key (tenant_id, event_id)
) strict;
--> statement-breakpoint
create index if not exists auditeur_erasures_subject on auditeur_erasures (tenant_id, subject_id);
--> statement-breakpoint

-- Erasure certificates the sealer signed. Insert-only.
create table if not exists auditeur_certificates (
  tenant_id text not null,
  event_id  text not null,
  payload   text not null,
  key_id    text not null,
  signature text not null,
  primary key (tenant_id, event_id)
) strict;
