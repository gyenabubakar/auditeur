-- Auditeur schema version 2: what Drizzle cannot express. Apply it after the tables.

create trigger auditeur_insert_only before update or delete on {{checkpoints}}
  for each row execute function {{refuse_change}}();
--> statement-breakpoint
create trigger auditeur_no_truncate before truncate on {{checkpoints}}
  for each statement execute function {{refuse_change}}();
--> statement-breakpoint
create trigger auditeur_insert_only before update or delete on {{receipts}}
  for each row execute function {{refuse_change}}();
--> statement-breakpoint
create trigger auditeur_no_truncate before truncate on {{receipts}}
  for each statement execute function {{refuse_change}}();
--> statement-breakpoint
insert into {{meta}} (key, value) values ('schema_version', '2')
on conflict (key) do update set value = excluded.value;
