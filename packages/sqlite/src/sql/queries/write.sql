-- The write path. The core inserts the rows; these are the reads it needs around them.

-- name: new_directory
-- The tenants that have a directory row in $1 not stored yet. $1: a JSON list of
-- { tenant_id, subject_id, email_hmac }.
select distinct x.value ->> 'tenant_id' as tenant_id
from json_each($1) x
where not exists (
  select 1 from auditeur_subjects s
  where s.tenant_id = x.value ->> 'tenant_id' and s.subject_id = x.value ->> 'subject_id'
    and s.email_hmac = x.value ->> 'email_hmac'
)

-- name: stored
-- Which of these entries are stored already. $1: a JSON list of { ord, tenant_id, id }.
select x.value ->> 'ord' as ord
from json_each($1) x
join auditeur_events e on e.tenant_id = x.value ->> 'tenant_id' and e.id = x.value ->> 'id'

-- name: claims
-- Which entry holds each idempotency key. $1: a JSON list of { ord, tenant_id, idempotency_key }.
select x.value ->> 'ord' as ord, k.event_id
from json_each($1) x
join auditeur_idempotency k
  on k.tenant_id = x.value ->> 'tenant_id' and k.idempotency_key = x.value ->> 'idempotency_key'

-- name: erased
-- Directory rows of people erased after the entry was written: the entry's key is gone, and
-- their email must not find them again. $1: a JSON list of { ord, tenant_id, subject_id, at }.
select distinct x.value ->> 'ord' as ord
from json_each($1) x
join auditeur_erasures r
  on r.tenant_id = x.value ->> 'tenant_id' and r.subject_id = x.value ->> 'subject_id'
    and r.erased_at >= x.value ->> 'at'
