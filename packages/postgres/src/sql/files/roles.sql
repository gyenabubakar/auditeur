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

-- The app: writes entries and keys, and reads them back. It can read checkpoints, purge
-- records and certificates, to verify, but not write them: it never holds the signing key.
grant select, insert on {{events}}, {{pending}}, {{keys}}, {{subjects}}, {{subject_refs}}, {{idempotency}} to auditeur_writer;
grant select on {{seals}}, {{heads}}, {{meta}}, {{checkpoints}}, {{receipts}}, {{holds}}, {{purges}}, {{certificates}} to auditeur_writer;
-- It also manages and delivers log streams, runs alert rules, counts coalesced entries and
-- fills the outbox.
grant select, insert, update, delete on {{streams}} to auditeur_writer;
grant select, insert, update on {{alert_states}} to auditeur_writer;
grant select, insert, update, delete on {{coalesce}} to auditeur_writer;
grant select, insert, delete on {{intake}} to auditeur_writer;
{{inline}}
-- The sealer: reads the queue and entries, writes seals, moves each tenant's chain head,
-- signs checkpoints and erasure certificates, and records what each anchor holds.
grant select on {{events}}, {{seals}}, {{meta}}, {{erasures}} to auditeur_sealer;
grant select, delete on {{pending}} to auditeur_sealer;
grant insert on {{seals}} to auditeur_sealer;
grant select, insert, update on {{heads}} to auditeur_sealer;
grant select, insert on {{checkpoints}}, {{receipts}}, {{certificates}} to auditeur_sealer;

-- Privacy requests and keys: places and releases holds, erases people and redacts entries,
-- and rewraps keys after a KEK rotation. Each writes its own entry, so it has the app's rights
-- too. It destroys and rewraps keys; it never deletes an entry.
grant auditeur_writer to auditeur_eraser;
grant insert, update (released_by, released_at) on {{holds}} to auditeur_eraser;
grant update (kek_id, wrapped, destroyed_at) on {{keys}} to auditeur_eraser;
grant delete on {{subjects}} to auditeur_eraser;
grant select, insert on {{erasures}} to auditeur_eraser;

-- The purge job: the only role that can delete entries, through the purge functions, and only
-- with a signed record. It writes its own entry too.
grant auditeur_writer to auditeur_purger;
grant insert on {{purges}} to auditeur_purger;
revoke all on function {{purge}}(text, text), {{drop_purged}}(text, text, jsonb), {{purge_cleanup}}(text, text, bigint, int), {{purge_ranges}}(text, text) from public;
grant execute on function {{purge}}(text, text), {{drop_purged}}(text, text, jsonb), {{purge_cleanup}}(text, text, bigint, int) to auditeur_purger;
grant select on {{purge_steps}} to auditeur_purger;
