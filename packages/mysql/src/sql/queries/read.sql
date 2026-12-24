-- Reading entries. Every column comes back as text, so every driver returns the same thing.
-- The short forms iso(), at(), texts() and bin() are in queries.ts.
-- MySQL returns no rows from a write, so an operation can be several statements, with a line of
-- only `;` between them: it returns the rows of its last `select`. A line of only `;;` ends the
-- operation, with no rows, when the write before it changed nothing.

-- name: entry
-- Part of the reads below: an entry, with its seal if it has one.
{{entry_select}}
from auditeur_events e
left join auditeur_seals s on s.tenant_id = e.tenant_id and s.event_id = e.id

-- name: entry_select
select e.tenant_id, e.id, cast(e.format as char) as format,
  to_base64(e.body) as body, lower(hex(e.body_hash)) as body_hash,
  cast(json_object(
    'action', e.action, 'actorType', e.actor_type, 'actorId', e.actor_id,
    'affectedUserId', e.affected_user_id, 'targetType', e.target_type, 'targetId', e.target_id,
    'outcome', e.outcome, 'changedFields', e.changed_fields, 'requestId', e.request_id,
    'callId', e.call_id, 'agentId', e.agent_id, 'agentName', e.agent_name,
    'country', e.country, 'occurredAt', iso(e.occurred_at),
    'idempotencyKey', e.idempotency_key, 'tier', e.tier
  ) as char) as `index`,
  iso(e.recorded_at) as recorded_at,
  cast(s.sequence as char) as sequence, lower(hex(s.prev_hash)) as prev_hash,
  lower(hex(s.hash)) as hash, iso(s.sealed_at) as sealed_at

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
left join auditeur_events a on a.tenant_id = $1 and a.id = $4
where e.tenant_id = $1
  and exists (
    select 1 from auditeur_subject_refs r
    where r.tenant_id = e.tenant_id and r.event_id = e.id and r.subject_id = $3
  )
  and ($4 is null or e.recorded_at > a.recorded_at or (e.recorded_at = a.recorded_at and e.id > a.id))
order by e.recorded_at, e.id
limit $2

-- name: scan_after
-- $1: tenant, $2: limit, $3: the id to start after.
{{entry}}
join auditeur_events a on a.tenant_id = $1 and a.id = $3
where e.tenant_id = $1
  and e.recorded_at >= a.recorded_at and (e.recorded_at > a.recorded_at or e.id > a.id)
order by e.recorded_at, e.id
limit $2

-- name: exists
-- $1: tenant, $2: entry id.
select 1 as found from auditeur_events where tenant_id = $1 and id = $2

-- name: by_idempotency_key
-- The entries that hold these idempotency keys. The rows exist, and may have been committed
-- after this transaction's snapshot: only a locking read sees them. Read in this order, so it
-- locks no other tenant's rows.
-- $1: a JSON list of { tenant_id, idempotency_key }.
{{entry_select}}
from json_table($1, '$[*]' columns (
  tenant_id bin(191) path '$.tenant_id', idempotency_key bin(512) path '$.idempotency_key'
)) x
straight_join auditeur_idempotency k force index (primary)
  on k.tenant_id = x.tenant_id and k.idempotency_key = x.idempotency_key
straight_join auditeur_events e force index (primary)
  on e.tenant_id = k.tenant_id and e.id = k.event_id
left join auditeur_seals s on s.tenant_id = e.tenant_id and s.event_id = e.id
for share of e, k

-- name: query
-- One page of a filtered query. $1: tenant, $2: limit. `where` and `order` are built from the
-- filter, with every value passed as a parameter from $3 on.
{{entry}}
where e.tenant_id = $1{{where}}
order by {{order}}
limit $2

-- name: count
-- How many entries match a filter. $1: tenant. `where` is built as for `query`.
select cast(count(*) as char) as count
from auditeur_events e
left join auditeur_seals s on s.tenant_id = e.tenant_id and s.event_id = e.id
where e.tenant_id = $1{{where}}

-- name: actions_since
-- Every action written by any tenant since $1.
select distinct action from auditeur_events where recorded_at >= at($1)

-- name: logging_started_at
select value from auditeur_meta where `key` = 'logging_started_at'

-- name: subjects_by_email
-- $1: tenant, $2: the email HMACs as a JSON list of hex strings.
select distinct s.subject_id
from texts($2) x
join auditeur_subjects s on s.tenant_id = $1 and s.email_hmac = unhex(x.value)
order by s.subject_id

-- name: pending_tenants
-- Tenants with unsealed entries, the longest waiting first. $1: limit.
select tenant_id from auditeur_pending
group by tenant_id
order by min(recorded_at), tenant_id
limit $1
