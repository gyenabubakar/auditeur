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
  execute format('grant usage on schema %I to auditeur_writer, auditeur_sealer', {{schema_name}});
end;
$$;

-- The app: writes entries and keys, and reads them back. It can read checkpoints, to verify,
-- but not write them: it never holds the signing key.
grant select, insert on {{events}}, {{pending}}, {{keys}}, {{subjects}}, {{subject_refs}}, {{idempotency}} to auditeur_writer;
grant select on {{seals}}, {{heads}}, {{meta}}, {{checkpoints}}, {{receipts}} to auditeur_writer;
{{inline}}
-- The sealer: reads the queue and entries, writes seals, moves each tenant's chain head,
-- signs checkpoints and records what each anchor holds.
grant select on {{events}}, {{seals}}, {{meta}} to auditeur_sealer;
grant select, delete on {{pending}} to auditeur_sealer;
grant insert on {{seals}} to auditeur_sealer;
grant select, insert, update on {{heads}} to auditeur_sealer;
grant select, insert on {{checkpoints}}, {{receipts}} to auditeur_sealer;
