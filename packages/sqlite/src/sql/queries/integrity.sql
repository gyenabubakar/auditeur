-- The chain, checkpoints and anchor receipts: what verify(), bundles and the checkpointer read.

-- name: now
-- The database clock, in milliseconds.
select now() as now

-- name: chain
-- Seals in sequence order, each with its entry, or nulls if the entry is gone.
-- $1: tenant, $2: first sequence, $3: limit.
select s.sequence, s.event_id, s.prev_hash, s.hash, s.sealed_at, {{entry_columns}}
from auditeur_seals s
left join auditeur_events e on e.tenant_id = s.tenant_id and e.id = s.event_id
where s.tenant_id = $1 and s.sequence >= $2
order by s.sequence
limit $3

-- name: head
-- $1: tenant.
select sequence, hash from auditeur_chain_heads where tenant_id = $1 and sequence > 0

-- name: unsealed
-- The tenant's queue, oldest first. $1: tenant, $2: limit.
select e.tenant_id, {{entry_columns}}, null as sequence
from auditeur_pending p
join auditeur_events e on e.tenant_id = p.tenant_id and e.id = p.id
where p.tenant_id = $1
order by p.recorded_at, p.id
limit $2

-- name: checkpoint_columns
-- Part of the checkpoint reads.
select c.tenant_id, c.sequence, c.head_hash, c.created_at, c.key_id, c.signature
from auditeur_checkpoints c

-- name: insert_checkpoint
-- A second checkpoint for the same tenant and sequence is ignored. `on conflict` would run the
-- trigger that refuses to replace one. $1: tenant, $2: sequence, $3: head hash, $4: created at,
-- $5: key id, $6: signature (base64).
insert into auditeur_checkpoints (tenant_id, sequence, head_hash, created_at, key_id, signature)
select $1, $2, $3, $4, $5, $6
where not exists (select 1 from auditeur_checkpoints where tenant_id = $1 and sequence = $2)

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
-- newest checkpoint, or the first seal past it is `max age` old. `cross join`: from each head to
-- its one seal, not through every seal.
-- $1: limit, $2: every, $3: max age in milliseconds.
select h.tenant_id
from (
  select tenant_id, sequence, (
    select coalesce(max(c.sequence), 0) from auditeur_checkpoints c
    where c.tenant_id = auditeur_chain_heads.tenant_id
  ) as covered
  from auditeur_chain_heads
) h
cross join auditeur_seals s on s.tenant_id = h.tenant_id and s.sequence = h.covered + 1
where h.sequence - h.covered >= cast($2 as integer)
  or s.sealed_at <= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-' || (cast($3 as real) / 1000) || ' seconds')
order by s.sealed_at, h.tenant_id
limit $1

-- name: insert_receipt
-- See `insert_checkpoint` for `not exists`.
-- $1: anchor, $2: tenant, $3: sequence, $4: receipt, $5: disagrees.
insert into auditeur_anchor_receipts (anchor, tenant_id, sequence, receipt, disagrees)
select $1, $2, $3, $4, $5 = 'true'
where not exists (
  select 1 from auditeur_anchor_receipts where anchor = $1 and tenant_id = $2 and sequence = $3
)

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
select count(*) as behind, min(c.created_at) as oldest,
  (select count(*) from auditeur_anchor_receipts d where d.anchor = $1 and d.disagrees) as disagrees
from auditeur_checkpoints c
where not exists (
  select 1 from auditeur_anchor_receipts r
  where r.anchor = $1 and r.tenant_id = c.tenant_id and r.sequence = c.sequence
)

-- name: entry_columns
-- Part of chain and unsealed: an entry's columns, as read.sql has them.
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
