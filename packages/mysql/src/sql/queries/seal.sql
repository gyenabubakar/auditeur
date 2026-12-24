-- The sealer: sequences and the hash chain. The hashes are computed by the app, from the
-- spec's seal hash, and written here.

-- name: lock_head
-- The tenant's chain head, created if missing, locked until the transaction ends. Waits for
-- another holder: inline sealing uses it. $1: tenant.
insert into auditeur_chain_heads (tenant_id, sequence, hash) values ($1, 0, null)
on duplicate key update sequence = auditeur_chain_heads.sequence
;
select cast(sequence as char) as sequence, lower(hex(hash)) as hash from auditeur_chain_heads
where tenant_id = $1
for update

-- name: create_head
-- $1: tenant.
insert into auditeur_chain_heads (tenant_id, sequence, hash) values ($1, 0, null)
on duplicate key update sequence = auditeur_chain_heads.sequence

-- name: try_lock_head
-- Locks the head, or returns nothing at once if another sealer or writer holds it. $1: tenant.
select cast(sequence as char) as sequence, lower(hex(hash)) as hash from auditeur_chain_heads
where tenant_id = $1
for update skip locked

-- name: head_sequence
-- $1: tenant.
select cast(sequence as char) as sequence from auditeur_chain_heads where tenant_id = $1

-- name: queued
-- The oldest entries in the tenant's queue. $1: tenant, $2: limit.
select p.id, iso(p.recorded_at) as recorded_at, lower(hex(e.body_hash)) as body_hash
from auditeur_pending p
join auditeur_events e on e.tenant_id = p.tenant_id and e.id = p.id
where p.tenant_id = $1
order by p.recorded_at, p.id
limit $2

-- name: append
-- Writes seals and moves the head, while the head is locked. $1: tenant, $2: the seals as a
-- JSON list, $3: the new head sequence, $4: the new head hash.
insert into auditeur_seals (tenant_id, sequence, event_id, prev_hash, hash)
select $1, x.sequence, x.event_id, unhex(x.prev_hash), unhex(x.hash)
from json_table($2, '$[*]' columns (
  sequence bigint path '$.sequence', event_id bin(48) path '$.event_id' error on error,
  prev_hash varchar(128) path '$.prev_hash', hash varchar(128) path '$.hash'
)) x
;
{{unqueue}}
;
update auditeur_chain_heads set sequence = $3, hash = unhex($4) where tenant_id = $1
;
select event_id, iso(sealed_at) as sealed_at
from auditeur_seals
where tenant_id = $1 and sequence > $3 - json_length($2) and sequence <= $3

-- name: unqueue
-- Part of append: takes the sealed entries out of the queue. Left out when sealing inline,
-- since those entries never enter it.
delete p from json_table($2, '$[*]' columns (event_id bin(48) path '$.event_id')) x
straight_join auditeur_pending p force index (primary) on p.tenant_id = $1 and p.id = x.event_id
