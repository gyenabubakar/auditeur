-- Auditeur schema version 1: triggers, and the schema version.
-- Triggers stop mistakes and bugs, not a database owner, who can drop them. MySQL runs no
-- trigger on TRUNCATE, which needs the DROP right: do not give it to the app's user.

-- Only a purge deletes entries: those between the first and last its stored record lists, until
-- its delete step is done. verify() reports one that the record does not list.
drop trigger if exists auditeur_events_no_delete;
--> statement-breakpoint
create trigger auditeur_events_no_delete before delete on auditeur_events for each row
if not exists (
  select 1
  from auditeur_seals s
  join auditeur_purges p on p.tenant_id = s.tenant_id
    and p.last_sequence >= s.sequence and p.first_sequence <= s.sequence
  where s.tenant_id = old.tenant_id and s.event_id = old.id
    and not exists (
      select 1 from auditeur_purge_steps d
      where d.tenant_id = p.tenant_id and d.purge_id = p.purge_id and d.step = 'deleted'
    )
) then
  signal sqlstate '45000' set message_text = 'auditeur: DELETE on auditeur_events is not allowed, audit tables are insert-only';
end if;
--> statement-breakpoint

-- A hold is never deleted, and only released once: its other columns never change.
drop trigger if exists auditeur_holds_release_only;
--> statement-breakpoint
create trigger auditeur_holds_release_only before update on auditeur_holds for each row
if old.released_at is not null or new.released_at is null
   or not (new.tenant_id <=> old.tenant_id and new.hold_id <=> old.hold_id
     and new.subject_id <=> old.subject_id and new.filter <=> old.filter
     and new.reason <=> old.reason and new.placed_by <=> old.placed_by
     and new.placed_at <=> old.placed_at) then
  signal sqlstate '45000' set message_text = 'auditeur: holds are only placed and released, not changed';
end if;
--> statement-breakpoint
drop trigger if exists auditeur_holds_no_delete;
--> statement-breakpoint
create trigger auditeur_holds_no_delete before delete on auditeur_holds for each row
signal sqlstate '45000' set message_text = 'auditeur: holds are only placed and released, not deleted';
--> statement-breakpoint
{{insert_only}}
insert ignore into auditeur_meta (`key`, value) values
  ('logging_started_at', concat(replace(cast(utc_timestamp(3) as char), ' ', 'T'), 'Z')){{storage_row}};
--> statement-breakpoint
-- Last, so a migration that stopped halfway runs again.
insert ignore into auditeur_meta (`key`, value) values ('schema_version', '1');
