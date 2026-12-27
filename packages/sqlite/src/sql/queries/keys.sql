-- The key store. Keys are wrapped with the KEK before they get here, and stored as base64.
-- A transaction that writes has the whole database to itself, so no query here takes a lock.

-- name: live
-- The live keys of tenant $1 that match {{wanted}}, a JSON list of { scope, subject } (subject
-- is null for tenant keys).
select k.kid, k.scope, k.subject_id, k.kek_id, k.wrapped
from json_each({{wanted}}) w
join auditeur_keys k on k.tenant_id = $1 and k.subject_id = w.value ->> 'subject'
where w.value ->> 'scope' = 'subject' and k.scope = 'subject' and k.destroyed_at is null
union all
select k.kid, k.scope, k.subject_id, k.kek_id, k.wrapped
from json_each({{wanted}}) w
join auditeur_keys k on k.tenant_id = $1 and k.scope = w.value ->> 'scope'
where k.scope not in ('subject', 'entry') and k.destroyed_at is null

-- name: for_entry
-- Stores the entry's new key, if any, and reads the subject and tenant keys it needs.
-- $1: tenant, $2: KEK id, $3: the entry key as a JSON list of { kid, wrapped, event_id }
-- (or []), $4: the wanted keys.
insert into auditeur_keys (tenant_id, kid, scope, event_id, kek_id, wrapped)
select $1, value ->> 'kid', 'entry', value ->> 'event_id', $2, value ->> 'wrapped'
from json_each($3)
;
{{live}}

-- name: create
-- Creates keys. A key another transaction created first is left alone: that key wins.
-- $1: tenant, $2: KEK id, $3: a JSON list of { kid, scope, subject, wrapped }.
insert into auditeur_keys (tenant_id, kid, scope, subject_id, kek_id, wrapped)
select $1, value ->> 'kid', value ->> 'scope', value ->> 'subject', $2, value ->> 'wrapped'
from json_each($3)
where true
on conflict do nothing
returning kid, scope, subject_id, kek_id, wrapped

-- name: get
-- $1: tenant, $2: kid.
select kid, scope, subject_id, kek_id, wrapped
from auditeur_keys
where tenant_id = $1 and kid = $2 and wrapped is not null

-- name: subject_kids
-- Every key the subject has had, destroyed ones too. $1: tenant, $2: subject.
select kid from auditeur_keys
where tenant_id = $1 and subject_id = $2
order by created_at, rowid

-- name: rewrap_due
-- Live keys under a KEK other than $1, at most $2, after the key ($3, $4) in primary key order,
-- so each batch goes on from the last instead of searching the table again.
select tenant_id, kid, scope, kek_id, wrapped
from auditeur_keys
where (tenant_id, kid) > ($3, $4) and wrapped is not null and kek_id <> $1
order by tenant_id, kid
limit $2

-- name: rewrap
-- Wraps keys with the KEK $1. $2: a JSON list of { tenant_id, kid, before, after } in base64.
-- A key whose wrapped value is no longer `before` (destroyed, or rewrapped by another run) is
-- left alone, so a destroyed key never comes back.
update auditeur_keys
set kek_id = $1, wrapped = x.value ->> 'after'
from json_each($2) x
where auditeur_keys.tenant_id = x.value ->> 'tenant_id' and auditeur_keys.kid = x.value ->> 'kid'
  and auditeur_keys.wrapped = x.value ->> 'before'
returning tenant_id

-- name: destroy
-- $1: tenant, $2: a JSON list of kids.
update auditeur_keys set wrapped = null, destroyed_at = now()
where tenant_id = $1 and kid in (select value from json_each($2)) and wrapped is not null
returning kid

-- name: claim_forgotten
-- The subjects whose keys may be deleted: all of them, since no other transaction can write
-- until this one ends. $2: subject ids as JSON.
select value as subject_id from json_each($2)

-- name: outbox_mentions
-- Whether an entry in the outbox mentions the subject. $1: tenant, $2: subject.
select 1 as mentioned
from auditeur_intake i
join json_each(i.entry, '$.subjects') s
where i.tenant_id = $1 and s.value ->> 'subjectId' = $2
limit 1

-- name: forget
-- Deletes the keys of what a purge removed from the log database of split storage: the
-- entries' own keys, and the keys of people no entry in the outbox mentions either.
-- $1: tenant, $2: entry ids as JSON, $3: subject ids as JSON.
{{forget_entries}}
;
delete from auditeur_keys
where tenant_id = $1 and subject_id in (select value from json_each($3))
  and subject_id not in (
    select s.value ->> 'subjectId'
    from auditeur_intake i
    join json_each(i.entry, '$.subjects') s
    where i.tenant_id = $1
  )

-- name: forget_entries
-- $1: tenant, $2: entry ids as JSON.
delete from auditeur_keys
where tenant_id = $1 and event_id in (select value from json_each($2))

-- name: forget_subjects
-- $1: tenant, $2: subject ids as JSON.
delete from auditeur_keys
where tenant_id = $1 and subject_id in (select value from json_each($2))
