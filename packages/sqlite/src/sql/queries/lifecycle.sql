-- Holds, erasure, redaction and purge. Each change runs in a transaction that has the whole
-- database to itself, so a hold is never placed while an erase, redact or purge checks the holds.

-- name: hold_columns
-- Part of the queries below.
tenant_id, hold_id, subject_id, filter, reason, placed_by, placed_at, released_by, released_at

-- name: holds
-- $1: tenant, $2: 'true' for active holds only.
select {{hold_columns}}
from auditeur_holds
where tenant_id = $1 and ($2 <> 'true' or released_at is null)
order by placed_at, hold_id

-- name: insert_hold
-- $1: tenant, $2: hold id, $3: subject, $4: filter as JSON, $5: reason, $6: placed by.
insert into auditeur_holds (tenant_id, hold_id, subject_id, filter, reason, placed_by)
values ($1, $2, $3, $4, $5, $6)
returning {{hold_columns}}

-- name: release_hold
-- $1: tenant, $2: hold id, $3: released by.
update auditeur_holds set released_by = $3, released_at = now()
where tenant_id = $1 and hold_id = $2 and released_at is null
returning {{hold_columns}}

-- name: covered
-- Whether a hold covers one of the entries {{where}} picks. $1: tenant, $2: 1.
select 1 as covered
from auditeur_events e
left join auditeur_seals s on s.tenant_id = e.tenant_id and s.event_id = e.id
where e.tenant_id = $1{{where}}
limit $2

-- name: mentions
-- Part of the conditions above: the entry mentions the subject {{subject}}.
exists (
  select 1 from auditeur_subject_refs r
  where r.tenant_id = e.tenant_id and r.event_id = e.id and r.subject_id = {{subject}}
)

-- name: count_mentions
-- $1: tenant, $2: subject.
select count(distinct event_id) as count
from auditeur_subject_refs
where tenant_id = $1 and subject_id = $2

-- name: destroy_subject_keys
-- $1: tenant, $2: subject.
update auditeur_keys set wrapped = null, destroyed_at = now()
where tenant_id = $1 and subject_id = $2 and wrapped is not null
returning kid

-- name: forget_subject
-- $1: tenant, $2: subject.
delete from auditeur_subjects where tenant_id = $1 and subject_id = $2

-- name: insert_erasure
-- $1: tenant, $2: entry, $3: subject, $4: request reference, $5: kids as JSON, $6: entries.
insert into auditeur_erasures (tenant_id, event_id, subject_id, request_ref, kids_destroyed, entries_affected)
values ($1, $2, $3, $4, $5, $6)
returning erased_at

-- name: entry_exists
-- $1: tenant, $2: entry id.
select 1 as found from auditeur_events where tenant_id = $1 and id = $2

-- name: destroy_entry_keys
-- $1: tenant, $2: entry id.
update auditeur_keys set wrapped = null, destroyed_at = now()
where tenant_id = $1 and event_id = $2 and wrapped is not null
returning kid

-- name: plan_purge
-- Sealed entries of a tier that happened before a time, and that no hold covers ({{where}}),
-- as runs of consecutive sequences. $1: tenant, $2: limit, $3: tier, $4: 'true' when the
-- tier is the default one, $5: before.
with picked as (
  select s.sequence
  from auditeur_events e
  join auditeur_seals s on s.tenant_id = e.tenant_id and s.event_id = e.id
  where e.tenant_id = $1
    and (e.tier = $3 or ($4 = 'true' and e.tier is null))
    and e.happened_at < at($5){{where}}
  order by s.sequence
  limit $2
)
select min(sequence) as first, max(sequence) as last, count(*) as count
from (select sequence, sequence - row_number() over (order by sequence) as run from picked)
group by run
order by min(sequence)

-- name: purge_pending
-- Whether an entry in the ranges is still stored: another purge may have deleted them all
-- since this one was planned. `cross join`, here and below, makes SQLite look up each range:
-- else it reads the tenant's whole chain, and compares each seal with every range.
-- $1: tenant, $2: the ranges as JSON, [[first, last], ...].
select iif(exists (
  select 1
  from json_each($2) r
  cross join auditeur_seals s
    on s.tenant_id = $1 and s.sequence between r.value ->> 0 and r.value ->> 1
  join auditeur_events e on e.tenant_id = s.tenant_id and e.id = s.event_id
), 'true', 'false') as pending

-- name: insert_purge
-- $1: the record as JSON, its signature in base64.
insert into auditeur_purges (tenant_id, purge_id, tier, before, ranges, count, created_at, key_id, signature)
select $1 ->> 'tenant_id', $1 ->> 'purge_id', $1 ->> 'tier', $1 ->> 'before', $1 -> 'ranges',
  $1 ->> 'count', $1 ->> 'created_at', $1 ->> 'key_id', $1 ->> 'signature'

-- name: purge_ranges
-- The ranges a stored purge record lists, as JSON. $1: tenant, $2: purge id.
select ranges from auditeur_purges where tenant_id = $1 and purge_id = $2

-- name: run_purge
-- Deletes the entries a stored purge record lists. The delete trigger allows only those.
-- $1: tenant, $2: purge id.
delete from auditeur_events
where tenant_id = $1 and id in (
  select s.event_id
  from auditeur_purges p
  cross join json_each(p.ranges) r
  cross join auditeur_seals s
    on s.tenant_id = $1 and s.sequence between r.value ->> 0 and r.value ->> 1
  where p.tenant_id = $1 and p.purge_id = $2
)

-- name: purge_step
-- Marks a step of a purge done, if another run has not yet.
-- $1: tenant, $2: purge id, $3: step.
insert into auditeur_purge_steps (tenant_id, purge_id, step)
select $1, $2, $3
where not exists (
  select 1 from auditeur_purge_steps where tenant_id = $1 and purge_id = $2 and step = $3
)

-- name: step_done
-- $1: tenant, $2: purge id, $3: step.
select 1 as done from auditeur_purge_steps where tenant_id = $1 and purge_id = $2 and step = $3

-- name: gone_entries
-- The entries of these ranges that are not stored any more. $1: tenant, $2: ranges as JSON.
select s.event_id
from json_each($2) r
cross join auditeur_seals s on s.tenant_id = $1 and s.sequence between r.value ->> 0 and r.value ->> 1
where not exists (
  select 1 from auditeur_events e where e.tenant_id = s.tenant_id and e.id = s.event_id
)

-- name: mentioned_in
-- The people these entries mention. $1: tenant, $2: entry ids as JSON.
select distinct subject_id from auditeur_subject_refs
where tenant_id = $1 and event_id in (select value from json_each($2))

-- name: forget_refs
-- $1: tenant, $2: entry ids as JSON.
delete from auditeur_subject_refs
where tenant_id = $1 and event_id in (select value from json_each($2))
;
delete from auditeur_idempotency
where tenant_id = $1 and event_id in (select value from json_each($2))

-- name: still_mentioned
-- Which of these people an entry still mentions. $1: tenant, $2: subject ids as JSON.
select x.value as subject_id
from json_each($2) x
where exists (
  select 1 from auditeur_subject_refs r where r.tenant_id = $1 and r.subject_id = x.value
)

-- name: forget_directory
-- $1: tenant, $2: subject ids as JSON.
delete from auditeur_subjects
where tenant_id = $1 and subject_id in (select value from json_each($2))

-- name: unclean_purges
-- The tenant's purges done deleting and not yet cleaned up, oldest first. $1: tenant.
select p.purge_id
from auditeur_purges p
where p.tenant_id = $1
  and exists (
    select 1 from auditeur_purge_steps d
    where d.tenant_id = p.tenant_id and d.purge_id = p.purge_id and d.step = 'deleted'
  )
  and not exists (
    select 1 from auditeur_purge_steps c
    where c.tenant_id = p.tenant_id and c.purge_id = p.purge_id and c.step = 'cleaned'
  )
order by p.created_at, p.purge_id

-- name: purge_records
-- $1: tenant.
select tenant_id, purge_id, tier, before, ranges, count, created_at, key_id, signature
from auditeur_purges
where tenant_id = $1
order by created_at, purge_id

-- name: tier_counts
-- $1: tenant.
select tier, count(*) as count, min(happened_at) as oldest
from auditeur_events
where tenant_id = $1
group by tier
order by tier

-- name: uncertified
-- Erasures whose entry is sealed and that have no certificate. $1: limit.
select x.tenant_id, x.event_id, x.subject_id, x.request_ref, x.kids_destroyed as kids,
  x.entries_affected, x.erased_at, s.sequence
from auditeur_erasures x
join auditeur_seals s on s.tenant_id = x.tenant_id and s.event_id = x.event_id
where not exists (
  select 1 from auditeur_certificates c where c.tenant_id = x.tenant_id and c.event_id = x.event_id
)
order by x.erased_at, x.tenant_id, x.event_id
limit $1

-- name: insert_certificate
-- A second certificate is ignored.
-- $1: tenant, $2: entry, $3: payload, $4: key id, $5: signature as base64.
insert into auditeur_certificates (tenant_id, event_id, payload, key_id, signature)
select $1, $2, $3, $4, $5
where not exists (select 1 from auditeur_certificates where tenant_id = $1 and event_id = $2)

-- name: certificate
-- $1: tenant, $2: entry.
select tenant_id, event_id, payload, key_id, signature
from auditeur_certificates
where tenant_id = $1 and event_id = $2
