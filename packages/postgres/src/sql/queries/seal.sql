-- The sealer: sequences and the hash chain. The hashes are computed by the app, from the
-- spec's seal hash, and written here.

-- name: lock_head
-- The tenant's chain head, created if missing, locked until the transaction ends. Waits for
-- another holder: inline sealing uses it. $1: tenant.
insert into {{heads}} (tenant_id, sequence, hash) values ($1, 0, null)
on conflict (tenant_id) do update set tenant_id = excluded.tenant_id
returning sequence::text as sequence, encode(hash, 'hex') as hash

-- name: create_head
-- $1: tenant.
insert into {{heads}} (tenant_id, sequence, hash) values ($1, 0, null)
on conflict (tenant_id) do nothing

-- name: try_lock_head
-- Locks the head, or returns nothing at once if another sealer or writer holds it. $1: tenant.
select sequence::text as sequence, encode(hash, 'hex') as hash from {{heads}}
where tenant_id = $1
for update skip locked

-- name: head_sequence
-- $1: tenant.
select sequence::text as sequence from {{heads}} where tenant_id = $1

-- name: queued
-- The oldest entries in the tenant's queue. $1: tenant, $2: limit.
select p.id,
  to_char(p.recorded_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as recorded_at,
  encode(e.body_hash, 'hex') as body_hash
from {{pending}} p
join {{events}} e on e.tenant_id = p.tenant_id and e.recorded_at = p.recorded_at and e.id = p.id
where p.tenant_id = $1
order by p.recorded_at, p.id
limit $2::int

-- name: append
-- Writes seals and moves the head, while the head is locked. $1: tenant, $2: the seals as a
-- JSON list, $3: the new head sequence, $4: the new head hash.
with sealed as (
  insert into {{seals}} (tenant_id, sequence, event_id, prev_hash, hash)
  select $1, x.sequence, x.event_id, decode(x.prev_hash, 'hex'), decode(x.hash, 'hex')
  from json_to_recordset($2::json) as x(sequence bigint, event_id text, prev_hash text, hash text)
  returning event_id, sealed_at
),{{unqueue}}
moved as (
  update {{heads}} set sequence = $3::bigint, hash = decode($4, 'hex') where tenant_id = $1
)
select event_id,
  to_char(sealed_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as sealed_at
from sealed

-- name: unqueue
-- Part of append: takes the sealed entries out of the queue. Left out when sealing inline,
-- since those entries never enter it.
unqueued as (
  delete from {{pending}} where tenant_id = $1 and id in (select event_id from sealed)
),
