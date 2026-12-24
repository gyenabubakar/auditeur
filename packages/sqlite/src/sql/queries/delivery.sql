-- Streams, alert state, coalescing windows and the outbox.

-- name: stream_columns
-- Part of the queries below.
tenant_id, stream_id, destination_type, config, filter, pii, cursor, status, failures,
  last_error, last_delivered_at, next_attempt_at, created_at

-- name: create_stream
-- $1: tenant, $2: stream, $3: destination type, $4: config, $5: filter as JSON, $6: pii,
-- $7: cursor.
insert into auditeur_streams (tenant_id, stream_id, destination_type, config, filter, pii, cursor, status)
values ($1, $2, $3, $4, $5, $6, $7, 'active')
returning {{stream_columns}}

-- name: update_stream
-- A change: each $n is null when unchanged. $1: tenant, $2: stream, $3: status, $4: config,
-- $5: destination type, $6: 'true' to set the filter, $7: the filter as JSON, $8: pii,
-- $9: cursor. Resuming or replaying clears the failures.
update auditeur_streams set
  status = coalesce($3, status),
  config = coalesce($4, config),
  destination_type = coalesce($5, destination_type),
  filter = iif($6 = 'true', $7, filter),
  pii = coalesce($8, pii),
  cursor = coalesce($9, cursor),
  failures = iif($3 is 'active' or $9 is not null, 0, failures),
  next_attempt_at = iif($3 is 'active' or $9 is not null, null, next_attempt_at)
where tenant_id = $1 and stream_id = $2
returning {{stream_columns}}

-- name: delete_stream
-- $1: tenant, $2: stream.
delete from auditeur_streams where tenant_id = $1 and stream_id = $2
returning stream_id

-- name: streams
-- $1: tenant.
select {{stream_columns}} from auditeur_streams where tenant_id = $1 order by stream_id

-- name: claim_streams
-- Streams that may be tried now and are behind their tenant's chain, the longest waiting
-- first, claimed until $3 so another worker skips them. $1: now, $2: limit, $3: claimed until.
update auditeur_streams set next_attempt_at = at($3)
where (tenant_id, stream_id) in (
  select s.tenant_id, s.stream_id
  from auditeur_streams s
  join auditeur_chain_heads h on h.tenant_id = s.tenant_id
  where s.status <> 'paused' and h.sequence > s.cursor
    and (s.next_attempt_at is null or s.next_attempt_at <= at($1))
  order by s.next_attempt_at, s.last_delivered_at, s.tenant_id, s.stream_id
  limit $2
)
returning {{stream_columns}}

-- name: stream_delivered
-- Moves the cursor, only if it is still where the batch was read from.
-- $1: tenant, $2: stream, $3: from, $4: to, $5: 'true' when entries were sent.
update auditeur_streams set
  cursor = $4,
  failures = 0,
  last_error = null,
  next_attempt_at = null,
  status = iif(status = 'failing', 'active', status),
  last_delivered_at = iif($5 = 'true', now(), last_delivered_at)
where tenant_id = $1 and stream_id = $2 and cursor = $3
returning stream_id

-- name: stream_failed
-- $1: tenant, $2: stream, $3: from, $4: error, $5: next attempt, $6: 'true' to set failing.
update auditeur_streams set
  failures = failures + 1,
  last_error = $4,
  next_attempt_at = at($5),
  status = iif($6 = 'true', 'failing', status)
where tenant_id = $1 and stream_id = $2 and cursor = $3
returning stream_id

-- name: stream_lag
-- Streams that are behind or not active, the furthest behind first. $1: limit.
select s.tenant_id, s.stream_id, s.status, s.failures, s.last_error, s.last_delivered_at,
  coalesce(h.sequence, 0) - s.cursor as behind
from auditeur_streams s
left join auditeur_chain_heads h on h.tenant_id = s.tenant_id
where s.status <> 'active' or coalesce(h.sequence, 0) > s.cursor
order by behind desc, s.tenant_id, s.stream_id
limit $1

-- name: tenants
-- Tenants with a sealed entry. $1: after (or null), $2: limit.
select tenant_id from auditeur_chain_heads
where $1 is null or tenant_id > $1
order by tenant_id
limit $2

-- name: alert_state
-- $1: tenant, $2: rule.
select tenant_id, rule_id, cursor, last_fired_at
from auditeur_alert_states
where tenant_id = $1 and rule_id = $2

-- name: set_alert_state
-- $1: tenant, $2: rule, $3: cursor, $4: last fired at.
insert into auditeur_alert_states (tenant_id, rule_id, cursor, last_fired_at)
values ($1, $2, $3, at($4))
on conflict (tenant_id, rule_id) do update
set cursor = excluded.cursor, last_fired_at = excluded.last_fired_at

-- name: coalesce
-- Counts one more entry in its window and returns the count after it.
-- $1: tenant, $2: action, $3: key hash, $4: window start, $5: window end, $6: after.
insert into auditeur_coalesce (tenant_id, action, key_hash, window_start, window_end, after, count, first_at, last_at)
values ($1, $2, $3, at($4), at($5), $6, 1, now(), now())
on conflict (tenant_id, action, key_hash, window_start) do update
set count = count + 1, last_at = excluded.last_at
returning count

-- name: closed_windows
-- $1: before, $2: limit.
select tenant_id, action, key_hash, window_start, window_end, after, count, first_at, last_at
from auditeur_coalesce
where window_end <= at($1)
order by window_end, tenant_id, action, key_hash
limit $2

-- name: close_window
-- Removes a window. Returns it only if it was still there with the count the summary used, so
-- its summary is written once and no later entry goes uncounted.
-- $1: tenant, $2: action, $3: key hash, $4: window start, $5: count.
delete from auditeur_coalesce
where tenant_id = $1 and action = $2 and key_hash = $3 and window_start = at($4) and count = $5
returning count

-- name: insert_intake
-- $1: the entries, as a JSON list of { tenant_id, id, entry }.
insert into auditeur_intake (tenant_id, id, entry)
select value ->> 'tenant_id', value ->> 'id', value -> 'entry'
from json_each($1)
returning recorded_at

-- name: intake
-- The oldest outbox entries. $1: limit.
select entry, recorded_at
from auditeur_intake
order by recorded_at, tenant_id, id
limit $1

-- name: intake_backlog
select count(*) as pending,
  cast(round((julianday('now') - julianday(min(recorded_at))) * 86400000) as integer) as oldest
from auditeur_intake

-- name: delete_intake
-- $1: a JSON list of { tenant_id, id }.
delete from auditeur_intake
where (tenant_id, id) in (select value ->> 'tenant_id', value ->> 'id' from json_each($1))
