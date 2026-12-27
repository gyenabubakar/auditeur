-- Applying migrations.

-- name: lock_name
-- MySQL's locks are for the whole server, and their names at most 64 characters long.
concat('auditeur_', left(sha2(coalesce(database(), ''), 256), 48))

-- name: lock
-- Held by the connection, so two deploys cannot migrate at once: MySQL commits before each
-- statement that changes a table, which ends every other lock. Null when no database is chosen.
select
  if(database() is null, null, cast(get_lock({{lock_name}}, 60) as char)) as locked,
  version() as version

-- name: unlock
select release_lock({{lock_name}}) as unlocked

-- name: table_exists
select table_name as found from information_schema.tables
where table_schema = database() and table_name = 'auditeur_meta'

-- name: version
select value from auditeur_meta where `key` = 'schema_version'
