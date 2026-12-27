-- Health: the sealer's backlog, and checks of the tables against what the adapter needs.

-- name: backlog
select count(*) as pending,
  cast(round((julianday('now') - julianday(min(recorded_at))) * 86400000) as integer) as oldest
from auditeur_pending

-- name: columns
-- Every column of each table, or one row with no name for a missing table.
-- $1: a JSON list of { key, name }.
select x.value ->> 'key' as key, c.name, lower(c.type) as type,
  iif(c."notnull", 'true', 'false') as not_null,
  iif(c.dflt_value is not null or c.hidden <> 0, 'true', 'false') as has_default
from json_each($1) x
left join pragma_table_xinfo(x.value ->> 'name') c

-- name: triggers
-- $1: a JSON list of { key, name }.
select x.value ->> 'key' as key, t.name
from json_each($1) x
join sqlite_schema t on t.type = 'trigger' and t.tbl_name = x.value ->> 'name'

-- name: schema_version
select value from auditeur_meta where key = 'schema_version'

-- name: meta_exists
-- $1: the meta table's name.
select name as found from sqlite_schema where type = 'table' and name = $1

-- name: storage
-- With split storage, which database this is: app or log. No row without split storage.
select value from auditeur_meta where key = 'storage'
