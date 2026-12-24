-- Reading entries. A driver gives every column as text, and a blob as base64.
-- The short forms now() and at() are in queries.ts.
-- SQLite writes to one table per statement, so an operation can be several statements, with a
-- line of only `;` between them: it returns the rows of its last `select`.

-- name: entry_columns
-- Part of the reads below, and the same in integrity.sql: an entry's columns.
e.id, e.format, e.body, e.body_hash,
  json_object(
    'action', e.action, 'actorType', e.actor_type, 'actorId', e.actor_id,
    'affectedUserId', e.affected_user_id, 'targetType', e.target_type, 'targetId', e.target_id,
    'outcome', e.outcome, 'changedFields', json(e.changed_fields), 'requestId', e.request_id,
    'callId', e.call_id, 'agentId', e.agent_id, 'agentName', e.agent_name,
    'country', e.country, 'occurredAt', e.occurred_at,
    'idempotencyKey', e.idempotency_key, 'tier', e.tier
  ) as "index",
  e.recorded_at

-- name: entry
-- Part of the reads below: an entry, with its seal if it has one.
select e.tenant_id, {{entry_columns}}, s.sequence, s.prev_hash, s.hash, s.sealed_at
from auditeur_events e
left join auditeur_seals s on s.tenant_id = e.tenant_id and s.event_id = e.id

-- name: by_id
-- $1: tenant, $2: entry id.
{{entry}}
where e.tenant_id = $1 and e.id = $2

-- name: scan
-- $1: tenant, $2: limit.
{{entry}}
where e.tenant_id = $1
order by e.recorded_at, e.id
limit $2

-- name: subject_entries
-- Entries that mention the subject, oldest first. $1: tenant, $2: limit, $3: subject,
-- $4: the id to start after, or null.
{{entry}}
where e.tenant_id = $1
  and exists (
    select 1 from auditeur_subject_refs r
    where r.tenant_id = e.tenant_id and r.event_id = e.id and r.subject_id = $3
  )
  and ($4 is null
    or (e.recorded_at, e.id) > (select recorded_at, id from auditeur_events where tenant_id = $1 and id = $4))
order by e.recorded_at, e.id
limit $2

-- name: scan_after
-- $1: tenant, $2: limit, $3: the id to start after.
{{entry}}
where e.tenant_id = $1
  and (e.recorded_at, e.id) > (select recorded_at, id from auditeur_events where tenant_id = $1 and id = $3)
order by e.recorded_at, e.id
limit $2

-- name: exists
-- $1: tenant, $2: entry id.
select 1 as found from auditeur_events where tenant_id = $1 and id = $2

-- name: by_idempotency_key
-- The entries that hold these idempotency keys. $1: a JSON list of { tenant_id, idempotency_key }.
{{entry}}
join auditeur_idempotency k on k.tenant_id = e.tenant_id and k.event_id = e.id
join json_each($1) x
  on x.value ->> 'tenant_id' = k.tenant_id and x.value ->> 'idempotency_key' = k.idempotency_key

-- name: query
-- One page of a filtered query. $1: tenant, $2: limit. `where` and `order` are built from the
-- filter, with every value passed as a parameter from $3 on.
{{entry}}
where e.tenant_id = $1{{where}}
order by {{order}}
limit $2

-- name: count
-- How many entries match a filter. $1: tenant. `where` is built as for `query`.
select count(*) as count
from auditeur_events e
left join auditeur_seals s on s.tenant_id = e.tenant_id and s.event_id = e.id
where e.tenant_id = $1{{where}}

-- name: actions_since
-- Every action written by any tenant since $1.
select distinct action from auditeur_events where recorded_at >= at($1)

-- name: logging_started_at
select value from auditeur_meta where key = 'logging_started_at'

-- name: subjects_by_email
-- $1: tenant, $2: the email HMACs as a JSON list of hex strings.
select distinct subject_id from auditeur_subjects
where tenant_id = $1 and email_hmac in (select value from json_each($2))
order by subject_id

-- name: pending_tenants
-- Tenants with unsealed entries, the longest waiting first. $1: limit.
select tenant_id from auditeur_pending
group by tenant_id
order by min(recorded_at), tenant_id
limit $1
