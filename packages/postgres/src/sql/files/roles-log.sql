
-- The app: writes entries and reads them back. It can read checkpoints, purge records and
-- certificates, to verify, but not write them: it never holds the signing key.
grant select, insert on {{events}}, {{pending}}, {{subjects}}, {{subject_refs}}, {{idempotency}} to auditeur_writer;
grant select on {{seals}}, {{heads}}, {{checkpoints}}, {{receipts}}, {{holds}}, {{purges}}, {{certificates}} to auditeur_writer;
-- Copying entries from an outbox leaves out the email of a person erased since: it reads who was erased, and when.
grant select (tenant_id, subject_id, erased_at) on {{erasures}} to auditeur_writer;
-- It also manages and delivers log streams, and runs alert rules.
grant select, insert, update, delete on {{streams}} to auditeur_writer;
grant select, insert, update on {{alert_states}} to auditeur_writer;
{{inline}}
-- The sealer: reads the queue and entries, writes seals, moves each tenant's chain head,
-- signs checkpoints and erasure certificates, and records what each anchor holds.
grant select on {{events}}, {{seals}}, {{meta}}, {{erasures}} to auditeur_sealer;
grant select, delete on {{pending}} to auditeur_sealer;
grant insert on {{seals}} to auditeur_sealer;
grant select, insert, update on {{heads}} to auditeur_sealer;
grant select, insert on {{checkpoints}}, {{receipts}}, {{certificates}} to auditeur_sealer;

-- Privacy requests: places and releases holds, erases people and redacts entries. It never
-- deletes an entry.
grant insert, update (released_by, released_at) on {{holds}} to auditeur_eraser;
grant delete on {{subjects}} to auditeur_eraser;
grant select, insert on {{erasures}} to auditeur_eraser;

-- The purge job: the only role that can delete entries, through the purge functions, and only
-- with a signed record.
grant insert on {{purges}} to auditeur_purger;
revoke all on function {{purge}}(text, text), {{drop_purged}}(text, text, jsonb), {{purge_cleanup}}(text, text, bigint, int), {{purge_ranges}}(text, text) from public;
grant execute on function {{purge}}(text, text), {{drop_purged}}(text, text, jsonb), {{purge_cleanup}}(text, text, bigint, int) to auditeur_purger;
grant select on {{purge_steps}} to auditeur_purger;
