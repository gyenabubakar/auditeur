-- Roles with the least rights each job needs. None of them can update, delete or truncate
-- entries. Grant them to your login roles, for example: grant auditeur_writer to app_user;
-- The app must not connect as the tables' owner, or these limits do not apply.

do $$
begin
  if not exists (select from pg_roles where rolname = 'auditeur_writer') then
    create role auditeur_writer nologin;
  end if;
  if not exists (select from pg_roles where rolname = 'auditeur_sealer') then
    create role auditeur_sealer nologin;
  end if;
  if not exists (select from pg_roles where rolname = 'auditeur_eraser') then
    create role auditeur_eraser nologin;
  end if;
  if not exists (select from pg_roles where rolname = 'auditeur_purger') then
    create role auditeur_purger nologin;
  end if;
  execute format(
    'grant usage on schema %I to auditeur_writer, auditeur_sealer, auditeur_eraser, auditeur_purger',
    {{schema_name}}
  );
end;
$$;

-- Privacy requests and the purge job each write their own entry, so they have the app's rights.
grant auditeur_writer to auditeur_eraser;
grant auditeur_writer to auditeur_purger;
grant select on {{meta}} to auditeur_writer;
{{log}}{{app}}