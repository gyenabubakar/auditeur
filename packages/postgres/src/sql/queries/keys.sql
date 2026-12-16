-- The key store. Keys are wrapped with the KEK before they get here, and sent as base64.

-- name: lock
-- Takes one lock per tenant, in tenant order, until the transaction ends. A transaction takes
-- it before it creates keys, and before an inline-sealed write, so two transactions that
-- write for new people in opposite order wait for each other instead of deadlocking.
-- $1: a JSON list of tenants.
select pg_advisory_xact_lock(hashtextextended('auditeur-keys:' || t.tenant, 0))::text as locked
from (select value as tenant from json_array_elements_text($1::json) order by value) t

-- name: live
-- Part of the queries below: the live keys of tenant $1 that match {{wanted}}, a JSON list
-- of { scope, subject } (subject is null for tenant keys). The subject keys are locked until
-- the transaction ends, in key order, so the cleanup after a purge, which deletes the keys of
-- people with no entries left, waits for a write that already read one: it would delete a key
-- the write is about to use. Postgres wants the UPDATE right for any lock: the writer has it
-- on `destroyed_at`, which no update can change alone (see the table's check constraint).
select kid, scope, subject_id, kek_id, wrapped
from (
  select k.kid, k.scope, k.subject_id, k.kek_id, encode(k.wrapped, 'base64') as wrapped
  from {{keys}} k
  join json_to_recordset({{wanted}}::json) as w(scope text, subject text)
    on k.scope = w.scope and k.subject_id is not distinct from w.subject
  where k.tenant_id = $1 and k.destroyed_at is null and k.scope <> 'subject'
  union all
  select * from (
    select k.kid, k.scope, k.subject_id, k.kek_id, encode(k.wrapped, 'base64') as wrapped
    from {{keys}} k
    join json_to_recordset({{wanted}}::json) as w(scope text, subject text)
      on k.scope = w.scope and k.subject_id is not distinct from w.subject
    where k.tenant_id = $1 and k.destroyed_at is null and k.scope = 'subject'
    order by k.kid
    for key share of k
  ) subject_keys
) live_keys

-- name: for_entry
-- Stores the entry's new key, if any, and reads the subject and tenant keys it needs.
-- $1: tenant, $2: KEK id, $3: the entry key as a JSON list of { kid, wrapped, event_id }
-- (or []), $4: the wanted keys.
with entry_key as (
  insert into {{keys}} (tenant_id, kid, scope, event_id, kek_id, wrapped)
  select $1, x.kid, 'entry', x.event_id, $2, decode(x.wrapped, 'base64')
  from json_to_recordset($3::json) as x(kid text, wrapped text, event_id text)
)
{{live}}

-- name: create
-- Creates keys. A key another transaction created first is left alone: that key wins.
-- Inserted in a fixed order, so two transactions creating the same keys cannot deadlock.
-- $1: tenant, $2: KEK id, $3: a JSON list of { kid, scope, subject, wrapped }.
insert into {{keys}} (tenant_id, kid, scope, subject_id, kek_id, wrapped)
select $1, x.kid, x.scope, x.subject, $2, decode(x.wrapped, 'base64')
from json_to_recordset($3::json) as x(kid text, scope text, subject text, wrapped text)
order by x.scope, x.subject
on conflict do nothing
returning kid, scope, subject_id, kek_id, encode(wrapped, 'base64') as wrapped

-- name: get
-- $1: tenant, $2: kid.
select kid, scope, subject_id, kek_id, encode(wrapped, 'base64') as wrapped
from {{keys}}
where tenant_id = $1 and kid = $2 and wrapped is not null

-- name: subject_kids
-- Every key the subject has had, destroyed ones too. $1: tenant, $2: subject.
select kid from {{keys}}
where tenant_id = $1 and scope = 'subject' and subject_id = $2
order by created_at, kid

-- name: rewrap_due
-- Live keys under a KEK other than $1, at most $2, after the key ($3, $4) in primary key order,
-- so each batch goes on from the last instead of searching the table again.
select tenant_id, kid, scope, kek_id, encode(wrapped, 'base64') as wrapped
from {{keys}}
where (tenant_id, kid) > ($3, $4) and wrapped is not null and kek_id <> $1
order by tenant_id, kid
limit $2

-- name: rewrap
-- Wraps keys with the KEK $1. $2: a JSON list of { tenant_id, kid, before, after } in base64.
-- A key whose wrapped value is no longer `before` (destroyed, or rewrapped by another run) is
-- left alone, so a destroyed key never comes back.
update {{keys}} k
set kek_id = $1, wrapped = decode(x.after, 'base64')
from json_to_recordset($2::json) as x(tenant_id text, kid text, before text, after text)
where k.tenant_id = x.tenant_id and k.kid = x.kid and k.wrapped = decode(x.before, 'base64')
returning k.tenant_id

-- name: destroy
-- $1: tenant, $2: a JSON list of kids.
update {{keys}} set wrapped = null, destroyed_at = clock_timestamp()
where tenant_id = $1 and kid in (select json_array_elements_text($2::json)) and wrapped is not null
returning kid

-- name: lock_forgotten
-- Run before `forget`, in the same transaction: waits for the writes that already read one of
-- these people's keys, so `forget` then sees their entries in the outbox. $1: tenant,
-- $2: subject ids as JSON.
select k.kid
from {{keys}} k
where k.tenant_id = $1 and k.scope = 'subject' and k.destroyed_at is null
  and k.subject_id in (select jsonb_array_elements_text($2::jsonb))
order by k.kid
for update of k

-- name: claim_forgotten
-- Run before `forget`, in the same transaction: the subjects whose keys `forget` may delete. A
-- person whose live key a write is using right now is left out, since that write gives them an
-- entry, and waiting for it could deadlock with a transaction that writes for several people.
-- $1: tenant, $2: subject ids as JSON.
with live as (
  select k.subject_id
  from {{keys}} k
  where k.tenant_id = $1 and k.scope = 'subject' and k.destroyed_at is null
    and k.subject_id in (select jsonb_array_elements_text($2::jsonb))
), locked as (
  select k.subject_id
  from {{keys}} k
  where k.tenant_id = $1 and k.scope = 'subject' and k.destroyed_at is null
    and k.subject_id in (select jsonb_array_elements_text($2::jsonb))
  order by k.kid
  for update of k skip locked
)
select s.value as subject_id
from jsonb_array_elements_text($2::jsonb) s
where s.value not in (select subject_id from live) or s.value in (select subject_id from locked)

-- name: outbox_mentions
-- Whether an entry in the outbox mentions the subject. $1: tenant, $2: subject.
select 1 as mentioned
from {{intake}} i
where i.tenant_id = $1
  and i.entry->'subjects' @> jsonb_build_array(jsonb_build_object('subjectId', $2::text))
limit 1

-- name: forget
-- Deletes the keys of what a purge removed from the log database of split storage: the
-- entries' own keys, and the keys of people no entry in the outbox mentions either.
-- $1: tenant, $2: entry ids as JSON, $3: subject ids as JSON.
delete from {{keys}} k
where k.tenant_id = $1 and (
  (k.event_id in (select jsonb_array_elements_text($2::jsonb)))
  or (
    k.scope = 'subject'
    and k.subject_id in (select jsonb_array_elements_text($3::jsonb))
    and not exists (
      select 1 from {{intake}} i
      where i.tenant_id = k.tenant_id
        and i.entry->'subjects' @> jsonb_build_array(jsonb_build_object('subjectId', k.subject_id))
    )
  )
)
