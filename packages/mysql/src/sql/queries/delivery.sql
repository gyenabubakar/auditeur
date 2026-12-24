-- Streams, alert state, coalescing windows and the outbox.

-- name: stream_columns
-- Part of the queries below.
tenant_id, stream_id, destination_type, config, cast(filter as char) as filter, pii,
  cast(`cursor` as char) as `cursor`, status, cast(failures as char) as failures, last_error,
  iso(last_delivered_at) as last_delivered_at, iso(next_attempt_at) as next_attempt_at,
  iso(created_at) as created_at

-- name: stream
-- Part of the queries below.
select {{stream_columns}} from auditeur_streams where tenant_id = $1 and stream_id = $2

-- name: create_stream
-- $1: tenant, $2: stream, $3: destination type, $4: config, $5: filter as JSON, $6: pii,
-- $7: cursor.
insert into auditeur_streams (tenant_id, stream_id, destination_type, config, filter, pii, `cursor`, status)
values ($1, $2, $3, $4, $5, $6, $7, 'active')
;
{{stream}}

-- name: update_stream
-- A change: each $n is null when unchanged. $1: tenant, $2: stream, $3: status, $4: config,
-- $5: destination type, $6: 'true' to set the filter, $7: the filter as JSON, $8: pii,
-- $9: cursor. Resuming or replaying clears the failures.
update auditeur_streams set
  failures = if($3 <=> 'active' or $9 is not null, 0, failures),
  next_attempt_at = if($3 <=> 'active' or $9 is not null, null, next_attempt_at),
  status = coalesce($3, status),
  config = coalesce($4, config),
  destination_type = coalesce($5, destination_type),
  filter = if($6 = 'true', cast($7 as json), filter),
  pii = coalesce($8, pii),
  `cursor` = coalesce($9, `cursor`)
where tenant_id = $1 and stream_id = $2
;;
{{stream}}

-- name: delete_stream
-- $1: tenant, $2: stream.
delete from auditeur_streams where tenant_id = $1 and stream_id = $2

-- name: streams
-- $1: tenant.
select {{stream_columns}} from auditeur_streams where tenant_id = $1 order by stream_id

-- name: due_streams
-- Part of claiming streams: those that may be tried now and are behind their tenant's chain,
-- the longest waiting first, locked. A stream another worker is claiming right now is left
-- out. The inner read picks them, so only they are locked, and the outer one checks each again
-- once it has the lock. $1: now, $2: limit.
select s.tenant_id, s.stream_id
from (
  select p.tenant_id, p.stream_id
  from auditeur_streams p
  join auditeur_chain_heads h on h.tenant_id = p.tenant_id
  where p.status <> 'paused' and h.sequence > p.`cursor`
    and (p.next_attempt_at is null or p.next_attempt_at <= at($1))
  order by p.next_attempt_at, p.last_delivered_at, p.tenant_id, p.stream_id
  limit $2
) due
straight_join auditeur_streams s on s.tenant_id = due.tenant_id and s.stream_id = due.stream_id
where s.status <> 'paused' and (s.next_attempt_at is null or s.next_attempt_at <= at($1))
for update of s skip locked

-- name: claim_due
-- Part of claiming streams: keeps other workers away from them until $2.
-- $1: a JSON list of { tenant_id, stream_id }.
update json_table($1, '$[*]' columns (
  due_tenant bin(191) path '$.tenant_id', due_stream bin(255) path '$.stream_id'
)) due
straight_join auditeur_streams s on s.tenant_id = due.due_tenant and s.stream_id = due.due_stream
set s.next_attempt_at = at($2)
;
select {{stream_columns}}
from json_table($1, '$[*]' columns (
  due_tenant bin(191) path '$.tenant_id', due_stream bin(255) path '$.stream_id'
)) due
straight_join auditeur_streams s on s.tenant_id = due.due_tenant and s.stream_id = due.due_stream

-- name: stream_delivered
-- Moves the cursor, only if it is still where the batch was read from.
-- $1: tenant, $2: stream, $3: from, $4: to, $5: 'true' when entries were sent.
update auditeur_streams set
  `cursor` = $4,
  failures = 0,
  last_error = null,
  next_attempt_at = null,
  status = if(status = 'failing', 'active', status),
  last_delivered_at = if($5 = 'true', utc_timestamp(3), last_delivered_at)
where tenant_id = $1 and stream_id = $2 and `cursor` = $3

-- name: stream_failed
-- $1: tenant, $2: stream, $3: from, $4: error, $5: next attempt, $6: 'true' to set failing.
update auditeur_streams set
  failures = failures + 1,
  last_error = $4,
  next_attempt_at = at($5),
  status = if($6 = 'true', 'failing', status)
where tenant_id = $1 and stream_id = $2 and `cursor` = $3

-- name: stream_lag
-- Streams that are behind or not active, the furthest behind first. $1: limit.
select s.tenant_id, s.stream_id, s.status, cast(s.failures as char) as failures, s.last_error,
  iso(s.last_delivered_at) as last_delivered_at,
  cast(coalesce(h.sequence, 0) - s.`cursor` as char) as behind
from auditeur_streams s
left join auditeur_chain_heads h on h.tenant_id = s.tenant_id
where s.status <> 'active' or coalesce(h.sequence, 0) > s.`cursor`
order by coalesce(h.sequence, 0) - s.`cursor` desc, s.tenant_id, s.stream_id
limit $1

-- name: tenants
-- Tenants with a sealed entry. $1: after (or null), $2: limit.
select tenant_id from auditeur_chain_heads
where $1 is null or tenant_id > $1
order by tenant_id
limit $2

-- name: alert_state
-- $1: tenant, $2: rule.
select tenant_id, rule_id, cast(`cursor` as char) as `cursor`, iso(last_fired_at) as last_fired_at
from auditeur_alert_states
where tenant_id = $1 and rule_id = $2

-- name: set_alert_state
-- $1: tenant, $2: rule, $3: cursor, $4: last fired at.
insert into auditeur_alert_states (tenant_id, rule_id, `cursor`, last_fired_at)
values ($1, $2, $3, at($4)) as fresh
on duplicate key update `cursor` = fresh.`cursor`, last_fired_at = fresh.last_fired_at

-- name: coalesce
-- Counts one more entry in its window and returns the count after it.
-- $1: tenant, $2: action, $3: key hash, $4: window start, $5: window end, $6: after.
insert into auditeur_coalesce (tenant_id, action, key_hash, window_start, window_end, after, count, first_at, last_at)
values ($1, $2, $3, at($4), at($5), $6, 1, utc_timestamp(3), utc_timestamp(3)) as fresh
on duplicate key update count = auditeur_coalesce.count + 1, last_at = fresh.last_at
;
select cast(count as char) as count from auditeur_coalesce
where tenant_id = $1 and action = $2 and key_hash = $3 and window_start = at($4)
for update

-- name: closed_windows
-- $1: before, $2: limit.
select tenant_id, action, key_hash, iso(window_start) as window_start,
  iso(window_end) as window_end, cast(after as char) as after, cast(count as char) as count,
  iso(first_at) as first_at, iso(last_at) as last_at
from auditeur_coalesce
where window_end <= at($1)
order by window_end, tenant_id, action, key_hash
limit $2

-- name: close_window
-- Removes a window. Changes a row only if it was still there with the count the summary used,
-- so its summary is written once and no later entry goes uncounted.
-- $1: tenant, $2: action, $3: key hash, $4: window start, $5: count.
delete from auditeur_coalesce
where tenant_id = $1 and action = $2 and key_hash = $3 and window_start = at($4) and count = $5

-- name: insert_intake
-- $1: the entries, as a JSON list of { tenant_id, id, entry }.
insert into auditeur_intake (tenant_id, id, entry)
select x.tenant_id, x.id, x.entry
from json_table($1, '$[*]' columns (
  tenant_id bin(191) path '$.tenant_id' error on error, id bin(48) path '$.id' error on error,
  entry json path '$.entry'
)) x
;
select iso(i.recorded_at) as recorded_at
from json_table($1, '$[*]' columns (
  ord for ordinality, tenant_id bin(191) path '$.tenant_id', id bin(48) path '$.id'
)) x
join auditeur_intake i on i.tenant_id = x.tenant_id and i.id = x.id
order by x.ord

-- name: intake
-- The oldest outbox entries. $1: limit.
select cast(entry as char) as entry, iso(recorded_at) as recorded_at
from auditeur_intake
order by recorded_at, tenant_id, id
limit $1

-- name: intake_backlog
select cast(count(*) as char) as pending,
  cast(timestampdiff(microsecond, min(recorded_at), utc_timestamp(6)) div 1000 as char) as oldest
from auditeur_intake

-- name: delete_intake
-- $1: a JSON list of { tenant_id, id }.
delete i from json_table($1, '$[*]' columns (
  tenant_id bin(191) path '$.tenant_id', id bin(48) path '$.id'
)) x
straight_join auditeur_intake i force index (primary) on i.tenant_id = x.tenant_id and i.id = x.id
