-- Auditeur schema version 2: what Drizzle cannot express. Apply it after the tables.

create trigger auditeur_insert_only before update or delete on auditeur_checkpoints
  for each row execute function auditeur_refuse_change();
--> statement-breakpoint
create trigger auditeur_no_truncate before truncate on auditeur_checkpoints
  for each statement execute function auditeur_refuse_change();
--> statement-breakpoint
create trigger auditeur_insert_only before update or delete on auditeur_anchor_receipts
  for each row execute function auditeur_refuse_change();
--> statement-breakpoint
create trigger auditeur_no_truncate before truncate on auditeur_anchor_receipts
  for each statement execute function auditeur_refuse_change();
--> statement-breakpoint
insert into auditeur_meta (key, value) values ('schema_version', '2')
on conflict (key) do update set value = excluded.value;