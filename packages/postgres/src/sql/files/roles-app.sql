
-- What every write needs: the app creates and reads data keys, counts coalesced entries and,
-- with split storage, fills the outbox.
grant select, insert on {{keys}} to auditeur_writer;
grant select, insert, update, delete on {{coalesce}} to auditeur_writer;
grant select, insert, delete on {{intake}} to auditeur_writer;
-- Privacy requests destroy keys (erase, redact) and rewrap them after a KEK rotation.
grant update (kek_id, wrapped, destroyed_at) on {{keys}} to auditeur_eraser;
{{purger_keys}}