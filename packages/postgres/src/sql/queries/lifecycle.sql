-- Holds, erasure, redaction and purge. Each change takes the tenant's lifecycle lock first, so
-- a hold is never placed while an erase, redact or purge is checking the holds.

-- name: lock
-- $1: tenant.
select pg_advisory_xact_lock(hashtextextended('auditeur.lifecycle:' || $1, 0))

-- name: hold_columns
-- Part of the queries below.
tenant_id, hold_id, subject_id, filter::text as filter, reason, placed_by,
  to_char(placed_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as placed_at,
  released_by,
  to_char(released_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as released_at

-- name: holds
-- $1: tenant, $2: 'true' for active holds only.
select {{hold_columns}}
from {{holds}}
where tenant_id = $1 and (not $2::boolean or released_at is null)
order by placed_at, hold_id

-- name: insert_hold
-- $1: tenant, $2: hold id, $3: subject, $4: filter as JSON, $5: reason, $6: placed by.
insert into {{holds}} (tenant_id, hold_id, subject_id, filter, reason, placed_by)
values ($1, $2, $3, $4::jsonb, $5, $6)
returning {{hold_columns}}

-- name: release_hold
-- $1: tenant, $2: hold id, $3: released by.
update {{holds}}
set released_by = $3, released_at = date_trunc('milliseconds', clock_timestamp())
where tenant_id = $1 and hold_id = $2 and released_at is null
returning {{hold_columns}}

-- name: covered
-- Whether a hold covers one of the entries {{where}} picks. $1: tenant, $2: 1.
select 1 as covered
from {{events}} e
left join {{seals}} s on s.tenant_id = e.tenant_id and s.event_id = e.id
where e.tenant_id = $1{{where}}
limit $2::int

-- name: mentions
-- Part of the conditions above: the entry mentions the subject {{subject}}.
exists (
  select 1 from {{subject_refs}} r
  where r.tenant_id = e.tenant_id and r.event_id = e.id and r.subject_id = {{subject}}
)

-- name: count_mentions
-- $1: tenant, $2: subject.
select count(distinct event_id)::text as count
from {{subject_refs}}
where tenant_id = $1 and subject_id = $2

-- name: destroy_subject_keys
-- $1: tenant, $2: subject.
update {{keys}} set wrapped = null, destroyed_at = clock_timestamp()
where tenant_id = $1 and scope = 'subject' and subject_id = $2 and wrapped is not null
returning kid

-- name: forget_subject
-- $1: tenant, $2: subject.
delete from {{subjects}} where tenant_id = $1 and subject_id = $2

-- name: insert_erasure
-- $1: tenant, $2: the data.erased entry, $3: subject, $4: request ref, $5: kids as JSON,
-- $6: entries affected.
insert into {{erasures}} (tenant_id, event_id, subject_id, request_ref, kids_destroyed, entries_affected)
values ($1, $2, $3, $4, $5::jsonb, $6::bigint)
returning to_char(erased_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as erased_at

-- name: entry_exists
-- $1: tenant, $2: entry id.
select 1 as found from {{events}} where tenant_id = $1 and id = $2

-- name: destroy_entry_keys
-- $1: tenant, $2: entry id.
update {{keys}} set wrapped = null, destroyed_at = clock_timestamp()
where tenant_id = $1 and scope = 'entry' and event_id = $2 and wrapped is not null
returning kid

-- name: plan_purge
-- Sealed entries of a tier that happened before a time, and that no hold covers ({{where}}),
-- as runs of consecutive sequences. $1: tenant, $2: limit, $3: tier, $4: 'true' when the
-- tier is the default one, $5: before.
with picked as (
  select s.sequence
  from {{events}} e
  join {{seals}} s on s.tenant_id = e.tenant_id and s.event_id = e.id
  where e.tenant_id = $1
    and (e.tier = $3 or ($4::boolean and e.tier is null))
    and coalesce(e.occurred_at, e.recorded_at) < $5::timestamptz{{where}}
  order by s.sequence
  limit $2::bigint
)
select min(sequence)::text as first, max(sequence)::text as last, count(*)::text as count
from (select sequence, sequence - row_number() over (order by sequence) as run from picked) runs
group by run
order by min(sequence)

-- name: purge_pending
-- Whether an entry in the ranges is still stored: another purge may have deleted them all
-- since this one was planned. $1: tenant, $2: the ranges as JSON, [[first, last], ...].
select exists (
  select 1
  from {{seals}} s
  join {{events}} e on e.tenant_id = s.tenant_id and e.id = s.event_id
  where s.tenant_id = $1
    and exists (
      select 1 from jsonb_array_elements($2::jsonb) r
      where s.sequence between (r->>0)::bigint and (r->>1)::bigint
    )
)::text as pending

-- name: insert_purge
-- $1: the record as JSON, its signature in base64.
insert into {{purges}} (tenant_id, purge_id, tier, before, ranges, count, created_at, key_id, signature)
select x.tenant_id, x.purge_id, x.tier, x.before, x.ranges, x.count, x.created_at, x.key_id,
  decode(x.signature, 'base64')
from jsonb_to_record($1::jsonb) as x(
  tenant_id text, purge_id text, tier text, before timestamptz, ranges jsonb, count bigint,
  created_at timestamptz, key_id text, signature text
)

-- name: run_purge
-- $1: tenant, $2: purge id.
select {{purge}}($1, $2)::text as result

-- name: drop_purged
-- $1: tenant, $2: purge id, $3: the partitions purge left whole, as it returned them
-- ([{ name, rows }]), or [] to drop none.
select {{drop_purged}}($1, $2, $3::jsonb)::text as result

-- name: unclean_purges
-- The tenant's purges done deleting and not yet cleaned up, oldest first. $1: tenant.
select p.purge_id
from {{purges}} p
where p.tenant_id = $1
  and exists (
    select 1 from {{purge_steps}} d
    where d.tenant_id = p.tenant_id and d.purge_id = p.purge_id and d.step = 'deleted'
  )
  and not exists (
    select 1 from {{purge_steps}} c
    where c.tenant_id = p.tenant_id and c.purge_id = p.purge_id and c.step = 'cleaned'
  )
order by p.created_at, p.purge_id

-- name: purge_cleanup
-- One batch. $1: tenant, $2: purge id, $3: the first sequence, $4: the batch size.
select {{purge_cleanup}}($1, $2, $3::bigint, $4::int)::text as result

-- name: purge_records
-- $1: tenant.
select tenant_id, purge_id, tier,
  to_char(before at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as before,
  ranges::text as ranges, count::text as count,
  to_char(created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as created_at,
  key_id, encode(signature, 'base64') as signature
from {{purges}}
where tenant_id = $1
order by created_at, purge_id

-- name: tier_counts
-- $1: tenant.
select tier, count(*)::text as count,
  to_char(min(coalesce(occurred_at, recorded_at)) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as oldest
from {{events}}
where tenant_id = $1
group by tier
order by tier nulls first

-- name: uncertified
-- Erasures whose entry is sealed and that have no certificate. $1: limit.
select x.tenant_id, x.event_id, x.subject_id, x.request_ref, x.kids_destroyed::text as kids,
  x.entries_affected::text as entries_affected,
  to_char(x.erased_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as erased_at,
  s.sequence::text as sequence
from {{erasures}} x
join {{seals}} s on s.tenant_id = x.tenant_id and s.event_id = x.event_id
where not exists (
  select 1 from {{certificates}} c where c.tenant_id = x.tenant_id and c.event_id = x.event_id
)
order by x.erased_at, x.tenant_id, x.event_id
limit $1::bigint

-- name: insert_certificate
-- $1: tenant, $2: entry, $3: payload, $4: key id, $5: signature as base64.
insert into {{certificates}} (tenant_id, event_id, payload, key_id, signature)
values ($1, $2, $3, $4, decode($5, 'base64'))
on conflict do nothing

-- name: certificate
-- $1: tenant, $2: entry.
select tenant_id, event_id, payload, key_id, encode(signature, 'base64') as signature
from {{certificates}}
where tenant_id = $1 and event_id = $2
