
-- Monthly partitions of auditeur_events, plus a default partition so a write never fails for
-- want of one. Run `select auditeur_create_partitions();` every month: it creates the
-- partitions for this month and the next 3 that do not exist yet. If a run was missed, entries
-- of a month may already be in the default partition, and Postgres refuses a partition for
-- that month while they are there: so the default partition is detached for a moment, those
-- entries are moved into the new partition, and the default partition is attached again. The
-- parent table is locked for writes meanwhile, which is short unless the default partition
-- is big. Moving entries does not change them, so their seals stay valid.
create function {{create_partitions}}(months_ahead int default 3) returns void
language plpgsql as $$
declare
  parent_schema text := (
    select ns.nspname from pg_class c join pg_namespace ns on ns.oid = c.relnamespace
    where c.oid = '{{events}}'::regclass
  );
  first_month date := date_trunc('month', clock_timestamp() at time zone 'UTC')::date;
  month_start date;
  month_from text;
  month_to text;
  partition_name text;
  stranded boolean;
  purging text;
begin
  for i in 0..months_ahead loop
    month_start := (first_month + make_interval(months => i))::date;
    partition_name := 'auditeur_events_' || to_char(month_start, 'YYYY_MM');

    if to_regclass(format('%I.%I', parent_schema, partition_name)) is null then
      month_from := month_start::text || ' 00:00:00+00';
      month_to := (month_start + interval '1 month')::date::text || ' 00:00:00+00';

      execute format(
        'select exists (select 1 from {{events}}_default where recorded_at >= %L and recorded_at < %L)',
        month_from, month_to
      ) into stranded;

      if stranded then
        execute 'alter table {{events}} detach partition {{events}}_default';
      end if;

      execute format(
        'create table %I.%I partition of {{events}} for values from (%L) to (%L)',
        parent_schema, partition_name, month_from, month_to
      );
      execute format(
        'create trigger auditeur_no_truncate before truncate on %I.%I for each statement execute function {{refuse_change}}()',
        parent_schema, partition_name
      );

      if stranded then
        purging := current_setting('auditeur.purging', true);
        perform set_config('auditeur.purging', 'on', true);
        execute format(
          'with moved as (delete from {{events}}_default where recorded_at >= %L and recorded_at < %L returning *)'
          ' insert into {{events}} select * from moved',
          month_from, month_to
        );
        perform set_config('auditeur.purging', coalesce(purging, ''), true);
        execute 'alter table {{events}} attach partition {{events}}_default default';
      end if;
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
