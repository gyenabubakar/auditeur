-- The chain, checkpoints and anchor receipts: what verify(), bundles and the checkpointer read.

-- name: now
-- The database clock, in milliseconds.
select to_char(clock_timestamp() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as now

-- name: chain
-- Seals in sequence order, each with its entry, or nulls if the entry is gone.
-- $1: tenant, $2: first sequence, $3: limit.
select s.sequence::text as sequence, s.event_id, encode(s.prev_hash, 'hex') as prev_hash,
  encode(s.hash, 'hex') as hash,
  to_char(s.sealed_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as sealed_at,
  e.id, e.format::text as format, encode(e.body, 'base64') as body,
  encode(e.body_hash, 'hex') as body_hash,
  json_build_object(
    'action', e.action, 'actorType', e.actor_type, 'actorId', e.actor_id,
    'affectedUserId', e.affected_user_id, 'targetType', e.target_type, 'targetId', e.target_id,
    'outcome', e.outcome, 'changedFields', to_json(e.changed_fields), 'requestId', e.request_id,
    'callId', e.call_id, 'agentId', e.agent_id, 'agentName', e.agent_name,
    'country', e.country,
    'occurredAt', to_char(e.occurred_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'idempotencyKey', e.idempotency_key, 'tier', e.tier
  )::text as index,
  to_char(e.recorded_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as recorded_at
-- The page of seals comes first, so only its own entries are joined, whatever the planner's
-- row estimates say.
from (
  select * from {{seals}}
  where tenant_id = $1 and sequence >= $2::bigint
  order by sequence
  limit $3::int
) s
left join {{events}} e on e.tenant_id = s.tenant_id and e.id = s.event_id
order by s.sequence

-- name: head
-- $1: tenant.
select sequence::text as sequence, encode(hash, 'hex') as hash
from {{heads}} where tenant_id = $1 and sequence > 0

-- name: unsealed
-- The tenant's queue, oldest first. $1: tenant, $2: limit.
{{entry}}
join {{pending}} p on p.tenant_id = e.tenant_id and p.id = e.id and p.recorded_at = e.recorded_at
where e.tenant_id = $1
order by p.recorded_at, p.id
limit $2::int

-- name: entry
-- Part of unsealed: an entry's columns, as read.sql has them.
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
  null::text as sequence
from {{events}} e

-- name: checkpoint_columns
-- Part of the checkpoint reads.
select c.tenant_id, c.sequence::text as sequence, encode(c.head_hash, 'hex') as head_hash,
  to_char(c.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as created_at,
  c.key_id, encode(c.signature, 'base64') as signature
from {{checkpoints}} c

-- name: insert_checkpoint
-- A second checkpoint for the same tenant and sequence is ignored.
-- $1: tenant, $2: sequence, $3: head hash (hex), $4: created at, $5: key id, $6: signature (base64).
insert into {{checkpoints}} (tenant_id, sequence, head_hash, created_at, key_id, signature)
values ($1, $2::bigint, decode($3, 'hex'), $4::timestamptz, $5, decode($6, 'base64'))
on conflict (tenant_id, sequence) do nothing

-- name: checkpoints
-- $1: tenant, $2: first sequence, $3: last sequence or null, $4: limit.
{{checkpoint_columns}}
where c.tenant_id = $1 and c.sequence >= $2::bigint
  and ($3::bigint is null or c.sequence <= $3::bigint)
order by c.sequence
limit $4::int

-- name: latest_checkpoint
-- $1: tenant.
{{checkpoint_columns}}
where c.tenant_id = $1
order by c.sequence desc
limit 1

-- name: checkpoints_due
-- Tenants due a checkpoint, the longest waiting first: the head is `every` seals past the
-- newest checkpoint, or the first seal past it is `max age` old.
-- $1: limit, $2: every, $3: max age in milliseconds.
select h.tenant_id
from {{heads}} h
cross join lateral (
  select coalesce(max(c.sequence), 0) as covered
  from {{checkpoints}} c where c.tenant_id = h.tenant_id
) c
join {{seals}} s on s.tenant_id = h.tenant_id and s.sequence = c.covered + 1
where h.sequence - c.covered >= $2::bigint
  or s.sealed_at <= clock_timestamp() - $3::bigint * interval '1 millisecond'
order by s.sealed_at, h.tenant_id
limit $1::int

-- name: insert_receipt
-- $1: anchor, $2: tenant, $3: sequence, $4: receipt, $5: disagrees.
insert into {{receipts}} (anchor, tenant_id, sequence, receipt, disagrees)
values ($1, $2, $3::bigint, $4, $5::boolean)
on conflict (anchor, tenant_id, sequence) do nothing

-- name: unanchored
-- Checkpoints the anchor has no copy of, oldest first. $1: anchor, $2: limit.
{{checkpoint_columns}}
where not exists (
  select 1 from {{receipts}} r
  where r.anchor = $1 and r.tenant_id = c.tenant_id and r.sequence = c.sequence
)
order by c.created_at, c.tenant_id, c.sequence
limit $2::int

-- name: anchor_lag
-- $1: anchor.
select count(*)::text as behind,
  to_char(min(c.created_at) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as oldest,
  (select count(*) from {{receipts}} d where d.anchor = $1 and d.disagrees)::text as disagrees
from {{checkpoints}} c
where not exists (
  select 1 from {{receipts}} r
  where r.anchor = $1 and r.tenant_id = c.tenant_id and r.sequence = c.sequence
)
