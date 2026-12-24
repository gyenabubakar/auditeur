-- The write path. mysql-dialect.ts inserts the rows; these are the reads it needs around them.

-- name: new_directory
-- The tenants that have a directory row in $1 not stored yet. $1: a JSON list of
-- { tenant_id, subject_id, email_hmac }.
select distinct x.tenant_id
from json_table($1, '$[*]' columns (
  tenant_id bin(191) path '$.tenant_id', subject_id bin(512) path '$.subject_id',
  email_hmac varchar(128) path '$.email_hmac'
)) x
left join auditeur_subjects s
  on s.tenant_id = x.tenant_id and s.subject_id = x.subject_id and s.email_hmac = unhex(x.email_hmac)
where s.tenant_id is null

-- name: stored
-- Which of these entries are stored already. $1: a JSON list of { ord, tenant_id, id }.
select cast(x.ord as char) as ord
from json_table($1, '$[*]' columns (
  ord int path '$.ord', tenant_id bin(191) path '$.tenant_id', id bin(48) path '$.id'
)) x
join auditeur_events e on e.tenant_id = x.tenant_id and e.id = x.id

-- name: claims
-- Which entry holds each idempotency key. The rows exist, and may have been committed after
-- this transaction's snapshot: only a locking read sees them.
-- $1: a JSON list of { ord, tenant_id, idempotency_key }.
select cast(x.ord as char) as ord, k.event_id
from json_table($1, '$[*]' columns (
  ord int path '$.ord', tenant_id bin(191) path '$.tenant_id',
  idempotency_key bin(512) path '$.idempotency_key'
)) x
straight_join auditeur_idempotency k force index (primary)
  on k.tenant_id = x.tenant_id and k.idempotency_key = x.idempotency_key
for share of k

-- name: erased
-- Directory rows of people erased after the entry was written: the entry's key is gone, and
-- their email must not find them again. $1: a JSON list of { ord, tenant_id, subject_id, at }.
select distinct cast(x.ord as char) as ord
from json_table($1, '$[*]' columns (
  ord int path '$.ord', tenant_id bin(191) path '$.tenant_id',
  subject_id bin(512) path '$.subject_id', at datetime(3) path '$.at'
)) x
join auditeur_erasures r
  on r.tenant_id = x.tenant_id and r.subject_id = x.subject_id and r.erased_at >= x.at
