-- Streams, alert state, coalescing windows and the outbox.

-- name: stream_columns
-- Part of the queries below.
tenant_id, stream_id, destination_type, config, filter::text as filter, pii,
  cursor::text as cursor, status, failures::text as failures, last_error,
  to_char(last_delivered_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as last_delivered_at,
  to_char(next_attempt_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as next_attempt_at,
  to_char(created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as created_at

-- name: create_stream
-- $1: tenant, $2: stream, $3: destination type, $4: config, $5: filter as JSON, $6: pii,
-- $7: cursor.
insert into {{streams}} (tenant_id, stream_id, destination_type, config, filter, pii, cursor, status)
values ($1, $2, $3, $4, $5::jsonb, $6, $7::bigint, 'active')
returning {{stream_columns}}

-- name: update_stream
-- A change: each $n is null when unchanged. $1: tenant, $2: stream, $3: status, $4: config,
-- $5: destination type, $6: 'true' to set the filter, $7: the filter as JSON, $8: pii,
-- $9: cursor. Resuming or replaying clears the failures.
update {{streams}} set
  status = coalesce($3::text, status),
  config = coalesce($4::text, config),
  destination_type = coalesce($5::text, destination_type),
  filter = case when $6::boolean then $7::jsonb else filter end,
  pii = coalesce($8::text, pii),
  cursor = coalesce($9::bigint, cursor),
  failures = case when $3::text = 'active' or $9::bigint is not null then 0 else failures end,
  next_attempt_at = case when $3::text = 'active' or $9::bigint is not null then null else next_attempt_at end
where tenant_id = $1 and stream_id = $2
returning {{stream_columns}}

-- name: delete_stream
-- $1: tenant, $2: stream.
delete from {{streams}} where tenant_id = $1 and stream_id = $2
returning stream_id

-- name: streams
-- $1: tenant.
select {{stream_columns}} from {{streams}} where tenant_id = $1 order by stream_id

-- name: claim_streams
-- Streams that may be tried now and are behind their tenant's chain, the longest waiting
-- first, claimed until $3 so another worker skips them. A stream another worker is claiming
-- right now is skipped too. $1: now, $2: limit, $3: claimed until.
with due as (
  select s.tenant_id as due_tenant, s.stream_id as due_stream
  from {{streams}} s
  join {{heads}} h on h.tenant_id = s.tenant_id
  where s.status <> 'paused' and h.sequence > s.cursor
    and (s.next_attempt_at is null or s.next_attempt_at <= $1::timestamptz)
  order by s.next_attempt_at nulls first, s.last_delivered_at nulls first, s.tenant_id, s.stream_id
  limit $2::int
  for update of s skip locked
)
update {{streams}} set next_attempt_at = $3::timestamptz
from due
where tenant_id = due.due_tenant and stream_id = due.due_stream
returning {{stream_columns}}

-- name: stream_delivered
-- Moves the cursor, only if it is still where the batch was read from.
-- $1: tenant, $2: stream, $3: from, $4: to, $5: 'true' when entries were sent.
update {{streams}} set
  cursor = $4::bigint,
  failures = 0,
  last_error = null,
  next_attempt_at = null,
  status = case when status = 'failing' then 'active' else status end,
  last_delivered_at = case
    when $5::boolean then date_trunc('milliseconds', clock_timestamp())
    else last_delivered_at
  end
where tenant_id = $1 and stream_id = $2 and cursor = $3::bigint
returning stream_id

-- name: stream_failed
-- $1: tenant, $2: stream, $3: from, $4: error, $5: next attempt, $6: 'true' to set failing.
update {{streams}} set
  failures = failures + 1,
  last_error = $4,
  next_attempt_at = $5::timestamptz,
  status = case when $6::boolean then 'failing' else status end
where tenant_id = $1 and stream_id = $2 and cursor = $3::bigint
returning stream_id

-- name: stream_lag
-- Streams that are behind or not active, the furthest behind first. $1: limit.
select s.tenant_id, s.stream_id, s.status, s.failures::text as failures, s.last_error,
  to_char(s.last_delivered_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as last_delivered_at,
  (coalesce(h.sequence, 0) - s.cursor)::text as behind
from {{streams}} s
left join {{heads}} h on h.tenant_id = s.tenant_id
where s.status <> 'active' or coalesce(h.sequence, 0) > s.cursor
order by coalesce(h.sequence, 0) - s.cursor desc, s.tenant_id, s.stream_id
limit $1::int

-- name: tenants
-- Tenants with a sealed entry. $1: after (or null), $2: limit.
select tenant_id from {{heads}}
where $1::text is null or tenant_id > $1
order by tenant_id
limit $2::int

-- name: alert_state
-- $1: tenant, $2: rule.
select tenant_id, rule_id, cursor::text as cursor,
  to_char(last_fired_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as last_fired_at
from {{alert_states}}
where tenant_id = $1 and rule_id = $2

-- name: set_alert_state
-- $1: tenant, $2: rule, $3: cursor, $4: last fired at.
insert into {{alert_states}} (tenant_id, rule_id, cursor, last_fired_at)
values ($1, $2, $3::bigint, $4::timestamptz)
on conflict (tenant_id, rule_id) do update
set cursor = excluded.cursor, last_fired_at = excluded.last_fired_at

-- name: coalesce
-- Counts one more entry in its window and returns the count after it.
-- $1: tenant, $2: action, $3: key hash, $4: window start, $5: window end, $6: after.
insert into {{coalesce}} (tenant_id, action, key_hash, window_start, window_end, after, count, first_at, last_at)
values ($1, $2, $3, $4::timestamptz, $5::timestamptz, $6::int, 1,
  date_trunc('milliseconds', clock_timestamp()), date_trunc('milliseconds', clock_timestamp()))
on conflict (tenant_id, action, key_hash, window_start) do update
set count = {{coalesce}}.count + 1, last_at = excluded.last_at
returning count::text as count

-- name: closed_windows
-- $1: before, $2: limit.
select tenant_id, action, key_hash,
  to_char(window_start at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as window_start,
  to_char(window_end at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as window_end,
  after::text as after, count::text as count,
  to_char(first_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as first_at,
  to_char(last_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as last_at
from {{coalesce}}
where window_end <= $1::timestamptz
order by window_end, tenant_id, action, key_hash
limit $2::int

-- name: close_window
-- Removes a window. Returns it only if it was still there with the count the summary used, so
-- its summary is written once and no later entry goes uncounted.
-- $1: tenant, $2: action, $3: key hash, $4: window start, $5: count.
delete from {{coalesce}}
where tenant_id = $1 and action = $2 and key_hash = $3 and window_start = $4::timestamptz
  and count = $5::bigint
returning count::text as count

-- name: forward_lock
-- Copies from outboxes go one at a time, until commit: a second copy of the same entries then
-- sees the first and skips them, instead of failing on the duplicate. $1: the events table.
select pg_advisory_xact_lock(hashtext($1))

-- name: insert_intake
-- $1: the entries, as a JSON list of { tenant_id, id, entry }.
insert into {{intake}} (tenant_id, id, entry)
select x.tenant_id, x.id, x.entry
from jsonb_to_recordset($1::jsonb) as x(tenant_id text, id text, entry jsonb)
returning to_char(recorded_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as recorded_at

-- name: intake
-- The oldest outbox entries. $1: limit.
select entry::text as entry,
  to_char(recorded_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as recorded_at
from {{intake}}
order by recorded_at, tenant_id, id
limit $1::int

-- name: intake_backlog
select count(*)::text as pending,
  round(extract(epoch from clock_timestamp() - min(recorded_at)) * 1000)::bigint::text as oldest
from {{intake}}

-- name: delete_intake
-- $1: a JSON list of { tenant_id, id }.
delete from {{intake}} i
using jsonb_to_recordset($1::jsonb) as x(tenant_id text, id text)
where i.tenant_id = x.tenant_id and i.id = x.id
