-- Reading entries. Every column comes back as text, so every driver returns the same thing.

-- name: entry
-- Part of the reads below: an entry's columns, with its seal if it has one.
select e.tenant_id, e.id, e.format::text as format,
  encode(e.body, 'base64') as body, encode(e.body_hash, 'hex') as body_hash,
  json_build_object(
    'action', e.action, 'actorType', e.actor_type, 'actorId', e.actor_id,
    'affectedUserId', e.affected_user_id, 'targetType', e.target_type, 'targetId', e.target_id,
    'outcome', e.outcome, 'changedFields', to_json(e.changed_fields), 'requestId', e.request_id,
    'callId', e.call_id, 'agentId', e.agent_id, 'agentName', e.agent_name,
    'country', e.country,
    'occurredAt', to_char(e.occurred_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'idempotencyKey', e.idempotency_key, 'tier', e.tier
  )::text as index,
  to_char(e.recorded_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as recorded_at,
  s.sequence::text as sequence, encode(s.prev_hash, 'hex') as prev_hash,
  encode(s.hash, 'hex') as hash,
  to_char(s.sealed_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as sealed_at
from {{events}} e
left join {{seals}} s on s.tenant_id = e.tenant_id and s.event_id = e.id

-- name: by_id
-- $1: tenant, $2: entry id.
{{entry}}
where e.tenant_id = $1 and e.id = $2

-- name: scan
-- $1: tenant, $2: limit.
{{entry}}
where e.tenant_id = $1
order by e.recorded_at, e.id
limit $2::int

-- name: subject_entries
-- Entries that mention the subject, oldest first. $1: tenant, $2: limit, $3: subject,
-- $4: the id to start after, or null.
{{entry}}
where e.tenant_id = $1
  and exists (
    select 1 from {{subject_refs}} r
    where r.tenant_id = e.tenant_id and r.event_id = e.id and r.subject_id = $3
  )
  and ($4::text is null
    or (e.recorded_at, e.id) > (select recorded_at, id from {{events}} where tenant_id = $1 and id = $4))
order by e.recorded_at, e.id
limit $2::int

-- name: scan_after
-- $1: tenant, $2: limit, $3: the id to start after.
{{entry}}
where e.tenant_id = $1
  and (e.recorded_at, e.id) > (select recorded_at, id from {{events}} where tenant_id = $1 and id = $3)
order by e.recorded_at, e.id
limit $2::int

-- name: exists
-- $1: tenant, $2: entry id.
select 1 as found from {{events}} where tenant_id = $1 and id = $2

-- name: by_idempotency_key
-- The entries that hold these idempotency keys. $1: a JSON list of { tenant_id, idempotency_key }.
{{entry}}
join {{idempotency}} k
  on k.tenant_id = e.tenant_id and k.event_id = e.id and k.recorded_at = e.recorded_at
join json_to_recordset($1::json) as x(tenant_id text, idempotency_key text)
  on x.tenant_id = k.tenant_id and x.idempotency_key = k.idempotency_key

-- name: query
-- One page of a filtered query. $1: tenant, $2: limit. `where` and `order` are built from the
-- filter, with every value passed as a parameter from $3 on.
{{entry}}
where e.tenant_id = $1{{where}}
order by {{order}}
limit $2::int

-- name: count
-- How many entries match a filter. $1: tenant; $2 is the limit slot of `query`, unused here.
-- `where` is built as for `query`.
select count(*)::text as count
from {{events}} e
left join {{seals}} s on s.tenant_id = e.tenant_id and s.event_id = e.id
where e.tenant_id = $1 and $2::int > 0{{where}}

-- name: actions_since
-- Every action written by any tenant since $1.
select distinct action from {{events}} where recorded_at >= $1::timestamptz

-- name: logging_started_at
select value from {{meta}} where key = 'logging_started_at'

-- name: subjects_by_email
-- $1: tenant, $2: the email HMACs as a JSON list of hex strings.
select distinct subject_id from {{subjects}}
where tenant_id = $1
  and email_hmac = any(array(select decode(jsonb_array_elements_text($2::jsonb), 'hex')))
order by subject_id

-- name: pending_tenants
-- Tenants with unsealed entries, the longest waiting first. $1: limit.
select tenant_id from {{pending}}
group by tenant_id
order by min(recorded_at), tenant_id
limit $1::int
