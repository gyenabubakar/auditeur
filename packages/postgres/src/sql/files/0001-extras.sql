-- Auditeur schema version 1: what Drizzle cannot express. Apply it after the tables.
-- Triggers stop mistakes and bugs, not a database owner, who can drop them.

create function {{refuse_change}}() returns trigger language plpgsql as $$
begin
  raise exception 'auditeur: % on % is not allowed, audit tables are insert-only', tg_op, tg_table_name;
end;
$$;
--> statement-breakpoint
create trigger auditeur_insert_only before update or delete on {{events}}
  for each row execute function {{refuse_change}}();
--> statement-breakpoint
create trigger auditeur_no_truncate before truncate on {{events}}
  for each statement execute function {{refuse_change}}();
--> statement-breakpoint
create trigger auditeur_insert_only before update or delete on {{seals}}
  for each row execute function {{refuse_change}}();
--> statement-breakpoint
create trigger auditeur_no_truncate before truncate on {{seals}}
  for each statement execute function {{refuse_change}}();
--> statement-breakpoint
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
{{partitions}}
insert into {{meta}} (key, value) values
  ('schema_version', '1'),
  ('logging_started_at', to_char(clock_timestamp() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
on conflict (key) do nothing;
