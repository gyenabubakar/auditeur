-- The chain, checkpoints and anchor receipts: what verify(), bundles and the checkpointer read.

-- name: now
-- The database clock, in milliseconds.
select iso(utc_timestamp(3)) as now

-- name: chain
-- Seals in sequence order, each with its entry, or nulls if the entry is gone.
-- $1: tenant, $2: first sequence, $3: limit.
select cast(s.sequence as char) as sequence, s.event_id, lower(hex(s.prev_hash)) as prev_hash,
  lower(hex(s.hash)) as hash, iso(s.sealed_at) as sealed_at, {{entry_columns}}
from (
  select * from auditeur_seals
  where tenant_id = $1 and sequence >= $2
  order by sequence
  limit $3
) s
left join auditeur_events e on e.tenant_id = s.tenant_id and e.id = s.event_id
order by s.sequence

-- name: head
-- $1: tenant.
select cast(sequence as char) as sequence, lower(hex(hash)) as hash
from auditeur_chain_heads where tenant_id = $1 and sequence > 0

-- name: unsealed
-- The tenant's queue, oldest first. $1: tenant, $2: limit.
select e.tenant_id, {{entry_columns}}, null as sequence
from auditeur_pending p
join auditeur_events e on e.tenant_id = p.tenant_id and e.id = p.id
where p.tenant_id = $1
order by p.recorded_at, p.id
limit $2

-- name: entry_columns
-- Part of chain and unsealed: an entry's columns, as read.sql has them.
e.id, cast(e.format as char) as format, to_base64(e.body) as body,
  lower(hex(e.body_hash)) as body_hash,
  cast(json_object(
    'action', e.action, 'actorType', e.actor_type, 'actorId', e.actor_id,
    'affectedUserId', e.affected_user_id, 'targetType', e.target_type, 'targetId', e.target_id,
    'outcome', e.outcome, 'changedFields', e.changed_fields, 'requestId', e.request_id,
    'callId', e.call_id, 'agentId', e.agent_id, 'agentName', e.agent_name,
    'country', e.country, 'occurredAt', iso(e.occurred_at),
    'idempotencyKey', e.idempotency_key, 'tier', e.tier
  ) as char) as `index`,
  iso(e.recorded_at) as recorded_at

-- name: checkpoint_columns
-- Part of the checkpoint reads.
select c.tenant_id, cast(c.sequence as char) as sequence, lower(hex(c.head_hash)) as head_hash,
  iso(c.created_at) as created_at, c.key_id, to_base64(c.signature) as signature
from auditeur_checkpoints c

-- name: insert_checkpoint
-- A second checkpoint for the same tenant and sequence is ignored. `ignore`, since
-- `on duplicate key update` would run the trigger that refuses changes.
-- $1: tenant, $2: sequence, $3: head hash (hex), $4: created at, $5: key id, $6: signature (base64).
insert ignore into auditeur_checkpoints (tenant_id, sequence, head_hash, created_at, key_id, signature)
values ($1, $2, unhex($3), at($4), $5, from_base64($6))

-- name: checkpoints
-- $1: tenant, $2: first sequence, $3: last sequence or null, $4: limit.
{{checkpoint_columns}}
where c.tenant_id = $1 and c.sequence >= $2 and ($3 is null or c.sequence <= $3)
order by c.sequence
limit $4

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
from auditeur_chain_heads h
cross join lateral (
  select coalesce(max(c.sequence), 0) as covered
  from auditeur_checkpoints c where c.tenant_id = h.tenant_id
) c
straight_join auditeur_seals s on s.tenant_id = h.tenant_id and s.sequence = c.covered + 1
where h.sequence - c.covered >= $2
  or s.sealed_at <= utc_timestamp(6) - interval (cast($3 as signed) * 1000) microsecond
order by s.sealed_at, h.tenant_id
limit $1

-- name: insert_receipt
-- See `insert_checkpoint` for `ignore`.
-- $1: anchor, $2: tenant, $3: sequence, $4: receipt, $5: disagrees.
insert ignore into auditeur_anchor_receipts (anchor, tenant_id, sequence, receipt, disagrees)
values ($1, $2, $3, $4, $5 = 'true')

-- name: unanchored
-- Checkpoints the anchor has no copy of, oldest first. $1: anchor, $2: limit.
{{checkpoint_columns}}
where not exists (
  select 1 from auditeur_anchor_receipts r
  where r.anchor = $1 and r.tenant_id = c.tenant_id and r.sequence = c.sequence
)
order by c.created_at, c.tenant_id, c.sequence
limit $2

-- name: anchor_lag
-- $1: anchor.
select cast(count(*) as char) as behind, iso(min(c.created_at)) as oldest,
  cast((
    select count(*) from auditeur_anchor_receipts d where d.anchor = $1 and d.disagrees = true
  ) as char) as disagrees
from auditeur_checkpoints c
where not exists (
  select 1 from auditeur_anchor_receipts r
  where r.anchor = $1 and r.tenant_id = c.tenant_id and r.sequence = c.sequence
)
