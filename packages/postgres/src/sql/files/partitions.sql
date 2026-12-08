
-- Monthly partitions of auditeur_events, plus a default partition so a write never fails for
-- want of one. Run `select auditeur_create_partitions();` every month: it creates the
-- partitions for this month and the next 3 that do not exist yet.
create function {{create_partitions}}(months_ahead int default 3) returns void
language plpgsql as $$
declare
  parent_schema text := (
    select ns.nspname from pg_class c join pg_namespace ns on ns.oid = c.relnamespace
    where c.oid = '{{events}}'::regclass
  );
  first_month date := date_trunc('month', clock_timestamp() at time zone 'UTC')::date;
  month_start date;
  partition_name text;
begin
  for i in 0..months_ahead loop
    month_start := (first_month + make_interval(months => i))::date;
    partition_name := 'auditeur_events_' || to_char(month_start, 'YYYY_MM');

    if to_regclass(format('%I.%I', parent_schema, partition_name)) is null then
      execute format(
        'create table %I.%I partition of {{events}} for values from (%L) to (%L)',
        parent_schema, partition_name,
        month_start::text || ' 00:00:00+00',
        (month_start + interval '1 month')::date::text || ' 00:00:00+00'
      );
      execute format(
        'create trigger auditeur_no_truncate before truncate on %I.%I for each statement execute function {{refuse_change}}()',
        parent_schema, partition_name
      );
    end if;
  end loop;
end;
$$;
--> statement-breakpoint
-- A partitioned table cannot have a unique index without the partition key, so one entry id
-- per tenant is kept by this trigger instead.
create function {{refuse_duplicate}}() returns trigger language plpgsql as $$
begin
  if exists (select 1 from {{events}} where tenant_id = new.tenant_id and id = new.id) then
    raise exception 'auditeur: entry % already exists in %', new.id, new.tenant_id;
  end if;

  return new;
end;
$$;
--> statement-breakpoint
create trigger auditeur_unique_id before insert on {{events}}
  for each row execute function {{refuse_duplicate}}();
--> statement-breakpoint
create table {{events}}_default partition of {{events}} default;
--> statement-breakpoint
create trigger auditeur_no_truncate before truncate on {{events}}_default
  for each statement execute function {{refuse_change}}();
--> statement-breakpoint
select {{create_partitions}}();
--> statement-breakpoint
