-- Health: the sealer's backlog, and checks of the tables against what the adapter needs.

-- name: backlog
select cast(count(*) as char) as pending,
  cast(timestampdiff(microsecond, min(recorded_at), utc_timestamp(6)) div 1000 as char) as oldest
from auditeur_pending

-- name: columns
-- Every column of each table, or one row with no name for a missing table. A text column's
-- collation is part of its type. $1: a JSON list of { key, name }.
select x.`key`, c.column_name as name,
  concat(c.column_type, if(c.collation_name is null, '', concat(' ', c.collation_name))) as type,
  if(c.is_nullable = 'NO', 'true', 'false') as not_null,
  if(c.column_default is not null or c.extra <> '', 'true', 'false') as has_default
from json_table($1, '$[*]' columns (
  `key` varchar(64) path '$.key',
  name varchar(64) character set utf8mb3 collate utf8mb3_general_ci path '$.name'
)) x
left join information_schema.columns c on c.table_schema = database() and c.table_name = x.name

-- name: triggers
-- $1: a JSON list of { key, name }.
select x.`key`, t.trigger_name as name
from json_table($1, '$[*]' columns (
  `key` varchar(64) path '$.key',
  name varchar(64) character set utf8mb3 collate utf8mb3_general_ci path '$.name'
)) x
join information_schema.triggers t
  on t.event_object_schema = database() and t.event_object_table = x.name

-- name: sees_triggers
-- The tables on which the user has the TRIGGER right, which MySQL needs before it shows their
-- triggers. A right on a database can name it with a pattern, such as `app\_%`.
-- $1: a JSON list of { key, name }.
select x.`key`
from json_table($1, '$[*]' columns (
  `key` varchar(64) path '$.key',
  name varchar(64) character set utf8mb3 collate utf8mb3_general_ci path '$.name'
)) x
where exists (select 1 from information_schema.user_privileges where privilege_type = 'TRIGGER')
  or exists (
    select 1 from information_schema.schema_privileges
    where privilege_type = 'TRIGGER' and database() like table_schema
  )
  or exists (
    select 1 from information_schema.table_privileges p
    where p.privilege_type = 'TRIGGER' and p.table_schema = database() and p.table_name = x.name
  )

-- name: schema_version
select value from auditeur_meta where `key` = 'schema_version'

-- name: meta_exists
-- $1: the meta table's name.
select table_name as found from information_schema.tables
where table_schema = database() and table_name = $1

-- name: storage
-- With split storage, which database this is: app or log. No row without split storage.
select value from auditeur_meta where `key` = 'storage'

-- name: session
select @@sql_mode as sql_mode, version() as version
