-- The write path. Parameters are JSON, so every driver sends them the same way.

-- name: insert
-- Writes entries, their idempotency claims, subject refs and directory rows, and (unless
-- sealing inline) their place in the sealer's queue, in one statement. A repeated
-- idempotency key never raises: its claim does nothing, and its entry is left out.
-- Rows another transaction may insert too (claims, directory rows) go in a fixed order, so
-- two transactions cannot deadlock on them.
-- $1: the rows, as a JSON list. A row copied from an outbox brings its `recorded_at`; the
-- others get the database clock. {{fresh}}, for copies only, leaves out ids already stored.
-- {{erased}}, for copies only, leaves out the directory rows of people erased after the entry
-- was written: the entry's key is gone, and their email must not find them again.
with input as (
  select x.*, coalesce(x.recorded_at, date_trunc('milliseconds', clock_timestamp())) as ts
  from json_to_recordset($1::json) as x(
    ord int, tenant_id text, id text, format smallint, body text, body_hash text,
    action text, actor_type text, actor_id text, affected_user_id text, target_type text,
    target_id text, outcome text, changed_fields text[], request_id text, call_id text,
    agent_id text, agent_name text, country text, occurred_at timestamptz, idempotency_key text, tier text, subjects json, directory json,
    recorded_at timestamptz
  )
  where true{{fresh}}
),
claimed as (
  insert into {{idempotency}} (tenant_id, idempotency_key, event_id, recorded_at)
  select tenant_id, idempotency_key, id, ts from input
  where idempotency_key is not null
  order by tenant_id, idempotency_key
  on conflict do nothing
  returning tenant_id, event_id
),
chosen as (
  select i.* from input i
  where i.idempotency_key is null
     or exists (select 1 from claimed c where c.tenant_id = i.tenant_id and c.event_id = i.id)
),
entries as (
  insert into {{events}} (
    tenant_id, recorded_at, id, format, body, body_hash, action, actor_type, actor_id,
    affected_user_id, target_type, target_id, outcome, changed_fields, request_id, call_id,
    agent_id, agent_name, country, occurred_at, idempotency_key, tier
  )
  select tenant_id, ts, id, format, decode(body, 'base64'), decode(body_hash, 'hex'), action,
    actor_type, actor_id, affected_user_id, target_type, target_id, outcome, changed_fields,
    request_id, call_id, agent_id, agent_name, country, occurred_at, idempotency_key, tier
  from chosen
  order by ord
),
refs as (
  insert into {{subject_refs}} (tenant_id, event_id, subject_id, role)
  select c.tenant_id, c.id, s.subject_id, s.role
  from chosen c, json_to_recordset(c.subjects) as s(subject_id text, role text)
  on conflict do nothing
),
directory as (
  insert into {{subjects}} (tenant_id, subject_id, email_hmac)
  select c.tenant_id, d.subject_id, decode(d.email_hmac, 'hex')
  from chosen c, json_to_recordset(c.directory) as d(subject_id text, email_hmac text)
  where true{{erased}}
  order by c.tenant_id, d.subject_id, d.email_hmac
  on conflict do nothing
){{queue}}
select ord::text as ord,
  to_char(ts at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as recorded_at
from chosen

-- name: new_directory
-- The tenants that have a directory row in $1 not stored yet. $1: a JSON list of
-- { tenant_id, subject_id, email_hmac }.
select distinct x.tenant_id
from json_to_recordset($1::json) as x(tenant_id text, subject_id text, email_hmac text)
where not exists (
  select 1 from {{subjects}} s
  where s.tenant_id = x.tenant_id and s.subject_id = x.subject_id
    and s.email_hmac = decode(x.email_hmac, 'hex')
)

-- name: queue
-- Part of insert: puts the new entries in the sealer's queue. Left out when sealing inline.
,
queued as (
  insert into {{pending}} (tenant_id, id, recorded_at)
  select tenant_id, id, ts from chosen
)
