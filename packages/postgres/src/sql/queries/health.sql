-- Health: the sealer's backlog, and checks of the tables against what the adapter needs.

-- name: backlog
select count(*)::text as pending,
  round(extract(epoch from clock_timestamp() - min(recorded_at)) * 1000)::bigint::text as oldest
from {{pending}}

-- name: columns
-- Every column of each table, or one row with no name for a missing table.
-- $1: a JSON list of { key, name }, name being the table's qualified name.
select x.key, a.attname as name, format_type(a.atttypid, a.atttypmod) as type,
  a.attnotnull::text as not_null,
  (a.atthasdef or a.attgenerated <> '' or a.attidentity <> '')::text as has_default
from json_to_recordset($1::json) as x(key text, name text)
left join pg_attribute a
  on a.attrelid = to_regclass(x.name) and a.attnum > 0 and not a.attisdropped

-- name: triggers
-- $1: a JSON list of { key, name }, name being the table's qualified name.
select x.key, t.tgname as name
from json_to_recordset($1::json) as x(key text, name text)
join pg_trigger t on t.tgrelid = to_regclass(x.name) and not t.tgisinternal

-- name: schema_version
select value from {{meta}} where key = 'schema_version'

-- name: meta_exists
-- $1: the meta table's qualified name.
select to_regclass($1)::text as found

-- name: storage
-- With split storage, which database this is: app or log. No row without split storage.
select value from {{meta}} where key = 'storage'
