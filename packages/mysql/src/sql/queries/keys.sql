-- The key store. Keys are wrapped with the KEK before they get here, and sent as base64.
-- `live_slot` is `s:<subject>` for a person's live key, `t:<scope>` for a tenant's, else null.
-- A statement here and in the other files that joins a list and locks what it finds names its
-- index: for a long list MySQL may read the whole tenant instead, and lock rows other writes use.

-- name: key_columns
k.kid, k.scope, k.subject_id, k.kek_id, to_base64(k.wrapped) as wrapped

-- name: wanted_table
-- Part of the queries below: {{wanted}}, a JSON list of { scope, subject }, as live slots.
(
  select if(w.scope = 'subject', concat('s:', w.subject), concat('t:', w.scope)) as slot
  from json_table({{wanted}}, '$[*]' columns (
    scope bin(16) path '$.scope', subject bin(512) path '$.subject'
  )) w
) want

-- name: live
-- The live keys of tenant $1 that match {{wanted}}, locked until the transaction ends, so the
-- cleanup after a purge, which deletes the keys of people with no entries left, waits for a
-- write that already read one: it would delete a key the write is about to use.
-- The inner read finds the keys without locks: a locking read that finds nothing locks the gap
-- where the key would go, and two writes for new people would then deadlock. The outer read
-- locks them by primary key, in key order, and sees their latest version.
select {{key_columns}}
from (
  select f.kid
  from {{wanted_table}}
  join auditeur_keys f on f.tenant_id = $1 and f.live_slot = want.slot
  order by f.kid
  limit 1000000
) found
straight_join auditeur_keys k force index (primary) on k.tenant_id = $1 and k.kid = found.kid
where k.destroyed_at is null
for share of k

-- name: insert_entry_key
-- $1: tenant, $2: KEK id, $3: the entry key as a JSON list of { kid, wrapped, event_id }.
insert into auditeur_keys (tenant_id, kid, scope, event_id, kek_id, wrapped)
select $1, x.kid, 'entry', x.event_id, $2, from_base64(x.wrapped)
from json_table($3, '$[*]' columns (
  kid bin(64) path '$.kid', wrapped varchar(1024) path '$.wrapped',
  event_id bin(48) path '$.event_id' error on error
)) x

-- name: insert_key
-- Part of creating keys. When another transaction created the key first, it fails with a
-- duplicate, which locks that key only for sharing. Nothing else would do: `on duplicate key
-- update` locks it for writing, so a write that already read it and now waits for the tenant's
-- lock would deadlock with this one, and a search for the missing keys would lock the gaps they
-- go in, which other tenants' new keys go in too.
-- $1: tenant, $2: kid, $3: scope, $4: subject, $5: KEK id, $6: the wrapped key.
insert into auditeur_keys (tenant_id, kid, scope, subject_id, kek_id, wrapped)
values ($1, $2, $3, $4, $5, from_base64($6))

-- name: created
-- Part of creating keys: every key asked for, also one committed after this transaction's
-- snapshot. They all exist, so this locks no gap.
-- $1: tenant, $2: a JSON list of { scope, subject }.
select {{key_columns}}
from json_table($2, '$[*]' columns (
  scope bin(16) path '$.scope', subject bin(512) path '$.subject'
)) x
straight_join auditeur_keys k force index (auditeur_keys_live) on k.tenant_id = $1
  and k.live_slot = if(x.scope = 'subject', concat('s:', x.subject), concat('t:', x.scope))
for share of k

-- name: get
-- $1: tenant, $2: kid.
select {{key_columns}}
from auditeur_keys k
where k.tenant_id = $1 and k.kid = $2 and k.wrapped is not null

-- name: subject_kids
-- Every key the subject has had, destroyed ones too. $1: tenant, $2: subject.
select kid from auditeur_keys
where tenant_id = $1 and subject_id = $2
order by created_at, kid

-- name: rewrap_due
-- Live keys under a KEK other than $1, at most $2, after the key ($3, $4) in primary key order,
-- so each batch goes on from the last instead of searching the table again.
select tenant_id, kid, scope, kek_id, to_base64(wrapped) as wrapped
from auditeur_keys
where tenant_id >= $3 and (tenant_id > $3 or kid > $4) and wrapped is not null and kek_id <> $1
order by tenant_id, kid
limit $2

-- name: rewrap
-- Wraps keys with the KEK $1. $2: a JSON list of { tenant_id, kid, before, after } in base64.
-- A key whose wrapped value is no longer `before` (destroyed, or rewrapped by another run) is
-- left alone, so a destroyed key never comes back.
update json_table($2, '$[*]' columns (
  tenant_id bin(191) path '$.tenant_id', kid bin(64) path '$.kid',
  prev varchar(1024) path '$.before', next varchar(1024) path '$.after'
)) x
straight_join auditeur_keys k force index (primary) on k.tenant_id = x.tenant_id and k.kid = x.kid
set k.kek_id = $1, k.wrapped = from_base64(x.next)
where k.wrapped = from_base64(x.prev)
;
select k.tenant_id
from json_table($2, '$[*]' columns (
  tenant_id bin(191) path '$.tenant_id', kid bin(64) path '$.kid',
  next varchar(1024) path '$.after'
)) x
straight_join auditeur_keys k on k.tenant_id = x.tenant_id and k.kid = x.kid
where k.wrapped = from_base64(x.next)

-- name: destroy
-- $1: tenant, $2: a JSON list of kids.
select k.kid
from texts($2) x
straight_join auditeur_keys k force index (primary) on k.tenant_id = $1 and k.kid = x.value
where k.wrapped is not null
order by k.kid
for update of k
;
update auditeur_keys k set k.wrapped = null, k.destroyed_at = utc_timestamp(6)
where k.tenant_id = $1 and k.kid in (select value from texts($2) x) and k.wrapped is not null

-- name: live_subjects
-- The people in $2, a JSON list, who have a live key. $1: tenant.
select k.subject_id, k.kid
from texts($2) x straight_join auditeur_keys k
  on k.tenant_id = $1 and k.live_slot = concat('s:', x.value)

-- name: lock_live
-- Locks these keys, and returns the people whose key no write is using right now. $1: tenant,
-- $2: kids as a JSON list.
select k.subject_id
from texts($2) x
straight_join auditeur_keys k force index (primary) on k.tenant_id = $1 and k.kid = x.value
order by k.kid
for update of k skip locked

-- name: lock_forgotten
-- Run before `forget`, in the same transaction: waits for the writes that already read one of
-- these people's keys, so `forget` then sees their entries in the outbox. $1: tenant,
-- $2: subject ids as JSON.
select k.kid
from texts($2) x straight_join auditeur_keys k force index (auditeur_keys_live)
  on k.tenant_id = $1 and k.live_slot = concat('s:', x.value)
order by k.kid
for update of k

-- name: outbox_mentions
-- Whether an entry in the outbox mentions the subject. $1: tenant, $2: subject.
select 1 as mentioned
from auditeur_intake i
where i.tenant_id = $1
  and json_contains(i.entry->'$.subjects', json_object('subjectId', $2))
limit 1

-- name: forget
-- Deletes the keys of what a purge removed from the log database of split storage: the
-- entries' own keys, and the keys of people no entry in the outbox mentions either.
-- $1: tenant, $2: entry ids as JSON, $3: subject ids as JSON.
{{forget_entries}}
;
delete k from texts($3) x
straight_join auditeur_keys k force index (auditeur_keys_subject)
  on k.tenant_id = $1 and k.subject_id = x.value
where not exists (
  select 1 from auditeur_intake i
  where i.tenant_id = $1
    and json_contains(i.entry->'$.subjects', json_object('subjectId', k.subject_id))
)

-- name: forget_entries
-- $1: tenant, $2: entry ids as JSON.
delete k from texts($2) x
straight_join auditeur_keys k force index (auditeur_keys_event)
  on k.tenant_id = $1 and k.event_id = x.value

-- name: forget_subjects
-- $1: tenant, $2: subject ids as JSON.
delete k from texts($2) x
straight_join auditeur_keys k force index (auditeur_keys_subject)
  on k.tenant_id = $1 and k.subject_id = x.value
