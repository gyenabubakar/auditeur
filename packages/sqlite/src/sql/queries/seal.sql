-- The sealer: sequences and the hash chain. The hashes are computed by the app, from the
-- spec's seal hash, and written here. A transaction that writes has the whole database to
-- itself, so no query here takes a lock.

-- name: create_head
-- $1: tenant.
insert into auditeur_chain_heads (tenant_id, sequence, hash) values ($1, 0, null)
on conflict do nothing

-- name: try_lock_head
-- The tenant's chain head. $1: tenant.
select sequence, hash from auditeur_chain_heads where tenant_id = $1

-- name: lock_head
-- The tenant's chain head, created if missing. $1: tenant.
{{create_head}}
;
{{try_lock_head}}

-- name: head_sequence
-- $1: tenant.
select sequence from auditeur_chain_heads where tenant_id = $1

-- name: queued
-- The oldest entries in the tenant's queue. $1: tenant, $2: limit.
select p.id, p.recorded_at, e.body_hash
from auditeur_pending p
join auditeur_events e on e.tenant_id = p.tenant_id and e.id = p.id
where p.tenant_id = $1
order by p.recorded_at, p.id
limit $2

-- name: append
-- Writes seals and moves the head. $1: tenant, $2: the seals as a JSON list, $3: the new head
-- sequence, $4: the new head hash.
insert into auditeur_seals (tenant_id, sequence, event_id, prev_hash, hash)
select $1, value ->> 'sequence', value ->> 'event_id', value ->> 'prev_hash', value ->> 'hash'
from json_each($2)
;
{{unqueue}}
;
update auditeur_chain_heads set sequence = $3, hash = $4 where tenant_id = $1
;
select event_id, sealed_at from auditeur_seals
where tenant_id = $1 and sequence > cast($3 as integer) - json_array_length($2)
  and sequence <= cast($3 as integer)

-- name: unqueue
-- Part of append: takes the sealed entries out of the queue. Left out when sealing inline,
-- since those entries never enter it.
delete from auditeur_pending
where tenant_id = $1 and id in (select value ->> 'event_id' from json_each($2))
