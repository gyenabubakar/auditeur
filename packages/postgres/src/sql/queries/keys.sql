-- The key store. Keys are wrapped with the KEK before they get here, and sent as base64.

-- name: live
-- Part of the queries below: the live keys of tenant $1 that match {{wanted}}, a JSON list
-- of { scope, subject } (subject is null for tenant keys).
select k.kid, k.scope, k.subject_id, k.kek_id, encode(k.wrapped, 'base64') as wrapped
from {{keys}} k
join json_to_recordset({{wanted}}::json) as w(scope text, subject text)
  on k.scope = w.scope and k.subject_id is not distinct from w.subject
where k.tenant_id = $1 and k.destroyed_at is null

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

-- name: destroy
-- $1: tenant, $2: a JSON list of kids.
update {{keys}} set wrapped = null, destroyed_at = clock_timestamp()
where tenant_id = $1 and kid in (select json_array_elements_text($2::json)) and wrapped is not null
