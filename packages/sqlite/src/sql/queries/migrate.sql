-- Applying migrations.

-- name: table_exists
select name as found from sqlite_schema where type = 'table' and name = 'auditeur_meta'

-- name: version
select value from auditeur_meta where key = 'schema_version'
