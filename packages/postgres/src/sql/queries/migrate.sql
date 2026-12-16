-- Applying migrations.

-- name: lock
-- Held until the transaction ends, so two deploys cannot migrate at once.
select pg_advisory_xact_lock(hashtext('auditeur_migrate'))::text

-- name: create_schema
create schema if not exists {{schema}}

-- name: table_exists
-- $1: a qualified table name.
select to_regclass($1)::text as found

-- name: version
select value from {{meta}} where key = 'schema_version'

-- name: set_version
-- $1: the schema version.
update {{meta}} set value = $1 where key = 'schema_version'
