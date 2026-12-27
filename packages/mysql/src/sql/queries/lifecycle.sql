-- Holds, erasure, redaction and purge. Each change takes the tenant's lifecycle lock first, so
-- a hold is never placed while an erase, redact or purge is checking the holds.

-- name: hold_columns
-- Part of the queries below.
tenant_id, hold_id, subject_id, cast(filter as char) as filter, reason, placed_by,
  iso(placed_at) as placed_at, released_by, iso(released_at) as released_at

-- name: hold
-- Part of the queries below.
select {{hold_columns}} from auditeur_holds where tenant_id = $1 and hold_id = $2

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
;
{{hold}}

-- name: release_hold
-- $1: tenant, $2: hold id, $3: released by.
update auditeur_holds set released_by = $3, released_at = utc_timestamp(3)
where tenant_id = $1 and hold_id = $2 and released_at is null
;;
{{hold}}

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
select cast(count(distinct event_id) as char) as count
from auditeur_subject_refs
where tenant_id = $1 and subject_id = $2

-- name: destroy_subject_keys
-- $1: tenant, $2: subject.
select kid from auditeur_keys
where tenant_id = $1 and subject_id = $2 and wrapped is not null
for update
;
update auditeur_keys set wrapped = null, destroyed_at = utc_timestamp(6)
where tenant_id = $1 and subject_id = $2 and wrapped is not null

-- name: forget_subject
-- $1: tenant, $2: subject.
delete from auditeur_subjects where tenant_id = $1 and subject_id = $2

-- name: insert_erasure
-- $1: tenant, $2: entry, $3: subject, $4: request reference, $5: kids as JSON, $6: entries.
insert into auditeur_erasures (tenant_id, event_id, subject_id, request_ref, kids_destroyed, entries_affected)
values ($1, $2, $3, $4, $5, $6)
;
select iso(erased_at) as erased_at from auditeur_erasures where tenant_id = $1 and event_id = $2

-- name: entry_exists
-- $1: tenant, $2: entry id.
select 1 as found from auditeur_events where tenant_id = $1 and id = $2

-- name: destroy_entry_keys
-- $1: tenant, $2: entry id.
select kid from auditeur_keys
where tenant_id = $1 and event_id = $2 and wrapped is not null
for update
;
update auditeur_keys set wrapped = null, destroyed_at = utc_timestamp(6)
where tenant_id = $1 and event_id = $2 and wrapped is not null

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
select cast(min(sequence) as char) as first, cast(max(sequence) as char) as last,
  cast(count(*) as char) as count
from (
  select sequence, sequence - cast(row_number() over (order by sequence) as signed) as run
  from picked
) runs
group by run
order by min(sequence)

-- name: purge_pending
-- Whether an entry in the ranges is still stored: another purge may have deleted them all
-- since this one was planned. {{ranges}}, here and below, is a condition on `s.sequence` with
-- the numbers in it: joined with a list, MySQL reads the tenant's whole chain for each range.
-- $1: tenant.
select 'true' as pending
from auditeur_seals s
straight_join auditeur_events e on e.tenant_id = s.tenant_id and e.id = s.event_id
where s.tenant_id = $1 and {{ranges}}
limit 1

-- name: insert_purge
-- $1: the record as JSON, its signature in base64.
insert into auditeur_purges (tenant_id, purge_id, tier, `before`, ranges, count, created_at, key_id, signature)
select x.tenant_id, x.purge_id, x.tier, cast(trim(trailing 'Z' from x.until) as datetime(3)),
  x.ranges, x.count, cast(trim(trailing 'Z' from x.created_at) as datetime(3)), x.key_id,
  from_base64(x.signature)
from json_table($1, '$' columns (
  tenant_id bin(191) path '$.tenant_id' error on error,
  purge_id bin(64) path '$.purge_id' error on error, tier bin(255) path '$.tier' error on error,
  until varchar(30) path '$.before', ranges json path '$.ranges', count bigint path '$.count',
  created_at varchar(30) path '$.created_at', key_id bin(255) path '$.key_id' error on error,
  signature varchar(2048) path '$.signature'
)) x

-- name: purge_ranges
-- The ranges a stored purge record lists, as JSON. $1: tenant, $2: purge id.
select cast(ranges as char) as ranges from auditeur_purges where tenant_id = $1 and purge_id = $2

-- name: run_purge
-- Deletes the entries of these ranges, from a stored purge record. $1: tenant.
delete e from auditeur_seals s
straight_join auditeur_events e force index (primary) on e.tenant_id = s.tenant_id and e.id = s.event_id
where s.tenant_id = $1 and {{ranges}}

-- name: purge_step
-- Marks a step of a purge done. `ignore`: another run may have done it first, and
-- `on duplicate key update` would run the trigger that refuses changes.
-- $1: tenant, $2: purge id, $3: step.
insert ignore into auditeur_purge_steps (tenant_id, purge_id, step) values ($1, $2, $3)

-- name: step_done
-- $1: tenant, $2: purge id, $3: step.
select 1 as done from auditeur_purge_steps where tenant_id = $1 and purge_id = $2 and step = $3

-- name: gone_entries
-- The entries of these ranges that are not stored any more. $1: tenant.
select s.event_id
from auditeur_seals s
left join auditeur_events e on e.tenant_id = s.tenant_id and e.id = s.event_id
where s.tenant_id = $1 and {{ranges}} and e.id is null

-- name: mentioned_in
-- The people these entries mention. $1: tenant, $2: entry ids as JSON.
select distinct r.subject_id
from texts($2) x
straight_join auditeur_subject_refs r on r.tenant_id = $1 and r.event_id = x.value

-- name: forget_refs
-- $1: tenant, $2: entry ids as JSON.
delete r from texts($2) x
straight_join auditeur_subject_refs r force index (auditeur_subject_refs_event)
  on r.tenant_id = $1 and r.event_id = x.value
;
delete k from texts($2) x
straight_join auditeur_idempotency k force index (auditeur_idempotency_event)
  on k.tenant_id = $1 and k.event_id = x.value

-- name: still_mentioned
-- Which of these people an entry still mentions. $1: tenant, $2: subject ids as JSON.
select x.value as subject_id
from texts($2) x
where exists (
  select 1 from auditeur_subject_refs r where r.tenant_id = $1 and r.subject_id = x.value
)

-- name: forget_directory
-- $1: tenant, $2: subject ids as JSON.
delete d from texts($2) x
straight_join auditeur_subjects d force index (primary)
  on d.tenant_id = $1 and d.subject_id = x.value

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
select tenant_id, purge_id, tier, iso(`before`) as `before`, cast(ranges as char) as ranges,
  cast(count as char) as count, iso(created_at) as created_at, key_id,
  to_base64(signature) as signature
from auditeur_purges
where tenant_id = $1
order by created_at, purge_id

-- name: tier_counts
-- $1: tenant.
select tier, cast(count(*) as char) as count, iso(min(happened_at)) as oldest
from auditeur_events
where tenant_id = $1
group by tier
order by tier

-- name: uncertified
-- Erasures whose entry is sealed and that have no certificate. $1: limit.
select x.tenant_id, x.event_id, x.subject_id, x.request_ref,
  cast(x.kids_destroyed as char) as kids, cast(x.entries_affected as char) as entries_affected,
  iso(x.erased_at) as erased_at, cast(s.sequence as char) as sequence
from auditeur_erasures x
join auditeur_seals s on s.tenant_id = x.tenant_id and s.event_id = x.event_id
where not exists (
  select 1 from auditeur_certificates c where c.tenant_id = x.tenant_id and c.event_id = x.event_id
)
order by x.erased_at, x.tenant_id, x.event_id
limit $1

-- name: insert_certificate
-- A second certificate is ignored. See `purge_step` for `ignore`.
-- $1: tenant, $2: entry, $3: payload, $4: key id, $5: signature as base64.
insert ignore into auditeur_certificates (tenant_id, event_id, payload, key_id, signature)
values ($1, $2, $3, $4, from_base64($5))

-- name: certificate
-- $1: tenant, $2: entry.
select tenant_id, event_id, payload, key_id, to_base64(signature) as signature
from auditeur_certificates
where tenant_id = $1 and event_id = $2
