-- Auditeur schema version 1: triggers, and the schema version.
-- Triggers stop mistakes and bugs, not someone with the database file, who can drop them.

-- Only a purge deletes entries: those between the first and last its stored record lists, until
-- its delete step is done. verify() reports one that the record does not list.
create trigger if not exists auditeur_events_no_delete before delete on auditeur_events
when not exists (
  select 1
  from auditeur_seals s
  join auditeur_purges p on p.tenant_id = s.tenant_id
    and p.last_sequence >= s.sequence and p.first_sequence <= s.sequence
  where s.tenant_id = old.tenant_id and s.event_id = old.id
    and not exists (
      select 1 from auditeur_purge_steps d
      where d.tenant_id = p.tenant_id and d.purge_id = p.purge_id and d.step = 'deleted'
    )
)
begin
  select raise(abort, 'auditeur: DELETE on auditeur_events is not allowed, audit tables are insert-only');
end;
--> statement-breakpoint

-- A hold is never deleted, and only released once: its other columns never change.
create trigger if not exists auditeur_holds_release_only before update on auditeur_holds
when old.released_at is not null or new.released_at is null
  or not (new.tenant_id is old.tenant_id and new.hold_id is old.hold_id
    and new.subject_id is old.subject_id and new.filter is old.filter
    and new.reason is old.reason and new.placed_by is old.placed_by
    and new.placed_at is old.placed_at)
begin
  select raise(abort, 'auditeur: holds are only placed and released, not changed');
end;
--> statement-breakpoint
create trigger if not exists auditeur_holds_no_delete before delete on auditeur_holds
begin
  select raise(abort, 'auditeur: holds are only placed and released, not deleted');
end;
--> statement-breakpoint
create trigger if not exists auditeur_holds_no_replace before insert on auditeur_holds
when exists (
  select 1 from auditeur_holds where tenant_id = new.tenant_id and hold_id = new.hold_id
)
begin
  select raise(abort, 'auditeur: holds are only placed and released, not replaced');
end;
--> statement-breakpoint
{{insert_only}}
insert into auditeur_meta (key, value) values
  ('logging_started_at', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')){{storage_row}}
on conflict do nothing;
--> statement-breakpoint
insert into auditeur_meta (key, value) values ('schema_version', '1') on conflict do nothing;
