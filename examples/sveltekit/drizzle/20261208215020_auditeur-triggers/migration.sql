-- Auditeur schema version 1: what Drizzle cannot express. Apply it after the tables.
-- Triggers stop mistakes and bugs, not a database owner, who can drop them.

create function auditeur_refuse_change() returns trigger language plpgsql as $$
begin
  -- Only the purge function deletes entries, and it says so for its own transaction.
  if tg_op = 'DELETE' and tg_table_name like 'auditeur_events%'
     and current_setting('auditeur.purging', true) = 'on' then
    return old;
  end if;

  raise exception 'auditeur: % on % is not allowed, audit tables are insert-only', tg_op, tg_table_name;
end;
$$;
--> statement-breakpoint
-- A hold is never deleted, and only released once: its other columns never change.
create function auditeur_refuse_hold_change() returns trigger language plpgsql as $$
begin
  if tg_op = 'UPDATE' and old.released_at is null and new.released_at is not null
     and (new.tenant_id, new.hold_id, new.subject_id, new.filter, new.reason, new.placed_by, new.placed_at)
       is not distinct from
       (old.tenant_id, old.hold_id, old.subject_id, old.filter, old.reason, old.placed_by, old.placed_at) then
    return new;
  end if;

  raise exception 'auditeur: holds are only placed and released, not %', lower(tg_op);
end;
$$;
--> statement-breakpoint
create trigger auditeur_release_only before update or delete on auditeur_holds
  for each row execute function auditeur_refuse_hold_change();
--> statement-breakpoint
create trigger auditeur_no_truncate before truncate on auditeur_holds
  for each statement execute function auditeur_refuse_change();
--> statement-breakpoint
create trigger auditeur_insert_only before update or delete on auditeur_purges
  for each row execute function auditeur_refuse_change();
--> statement-breakpoint
create trigger auditeur_no_truncate before truncate on auditeur_purges
  for each statement execute function auditeur_refuse_change();
--> statement-breakpoint
create trigger auditeur_insert_only before update or delete on auditeur_erasures
  for each row execute function auditeur_refuse_change();
--> statement-breakpoint
create trigger auditeur_no_truncate before truncate on auditeur_erasures
  for each statement execute function auditeur_refuse_change();
--> statement-breakpoint
create trigger auditeur_insert_only before update or delete on auditeur_certificates
  for each row execute function auditeur_refuse_change();
--> statement-breakpoint
create trigger auditeur_insert_only before update or delete on auditeur_purge_steps
  for each row execute function auditeur_refuse_change();
--> statement-breakpoint
create trigger auditeur_no_truncate before truncate on auditeur_purge_steps
  for each statement execute function auditeur_refuse_change();
--> statement-breakpoint
create trigger auditeur_no_truncate before truncate on auditeur_certificates
  for each statement execute function auditeur_refuse_change();
--> statement-breakpoint
-- The only way entries are deleted. It runs as the tables' owner, for the auditeur_purger role
-- only, and deletes exactly what the purge record p_purge_id lists: the record must already be
-- stored, in the same transaction. Partitions whose every row goes are left for
-- auditeur_drop_purged, so this transaction never locks out the app's writes. What the entries leave
-- behind (subject references, keys) is cleaned up later, in batches, by auditeur_purge_cleanup.
-- Returns { deleted, partitions }.
create function auditeur_purge(p_tenant text, p_purge_id text) returns jsonb
language plpgsql security definer as $$
declare
  listed int8multirange := auditeur_purge_ranges(p_tenant, p_purge_id);
  part regclass;
  total bigint;
  hit bigint;
  n bigint;
  deleted bigint := 0;
  droppable jsonb := '[]';
begin
  perform set_config('auditeur.purging', 'on', true);

  -- How many rows each partition (or the unpartitioned table) holds, and how many of them the
  -- record lists: one bulk join, which Postgres can run in parallel. Row-by-row lookups by id
  -- would search every partition for each row.
  for part, total, hit in execute
    'select e.tableoid::regclass, count(*), count(*) filter (where e.tenant_id = $1 and s.sequence <@ $2)
     from auditeur_events e left join auditeur_seals s on s.tenant_id = e.tenant_id and s.event_id = e.id
     group by 1'
    using p_tenant, listed
  loop
    continue when hit = 0;

    -- A month whose every row goes is left whole for auditeur_drop_purged, with its row count. If it
    -- never drops it (a hold came first), it stays whole.
    if total = hit and exists (
      select 1 from pg_inherits i join pg_class c on c.oid = i.inhrelid
      where i.inhparent = 'auditeur_events'::regclass and c.oid = part
        and pg_get_expr(c.relpartbound, c.oid) <> 'DEFAULT'
    ) then
      droppable := droppable || jsonb_build_object('name', part::text, 'rows', total);
      continue;
    end if;

    execute format(
      'delete from %s e using auditeur_seals s where s.tenant_id = $1 and s.sequence <@ $2'
      ' and e.tenant_id = s.tenant_id and e.id = s.event_id',
      part
    ) using p_tenant, listed;
    get diagnostics n = row_count;
    deleted := deleted + n;
  end loop;

  return jsonb_build_object('deleted', deleted, 'partitions', droppable);
end;
$$;
--> statement-breakpoint
-- The sequences one purge record lists, as one value; null when there is no such record.
create function auditeur_purge_ranges(p_tenant text, p_purge_id text) returns int8multirange
language sql stable as $$
  select range_agg(int8range((r->>0)::bigint, (r->>1)::bigint, '[]'))
  from auditeur_purges p cross join lateral jsonb_array_elements(p.ranges) r
  where p.tenant_id = p_tenant and p.purge_id = p_purge_id
$$;
--> statement-breakpoint
-- Cleans up after one purge record, one batch of its sequences at a time, in the caller's
-- transaction: the subject references, idempotency keys and own keys of its deleted entries,
-- then the keys and directory rows of people no remaining entry mentions. An entry the record
-- lists that is still there (its partition was not dropped: a hold came first) keeps
-- everything. Runs only once the record's `deleted` step is done (see auditeur_drop_purged): before
-- that, months left for the drop would look like entries that stay. Returns { next, entries,
-- subjects }: the sequence to start the next batch from, or null when the record is done, which
-- it then marks `cleaned`; and the entries and people whose keys can go. In the log database of
-- split storage the keys are in the app database, so the caller deletes them there.
create function auditeur_purge_cleanup(p_tenant text, p_purge_id text, p_from bigint, p_limit int)
returns jsonb
language plpgsql security definer as $$
declare
  listed int8multirange := auditeur_purge_ranges(p_tenant, p_purge_id);
  last bigint;
begin
  if not exists (
    select 1 from auditeur_purge_steps
    where tenant_id = p_tenant and purge_id = p_purge_id and step = 'deleted'
  ) then
    raise exception 'auditeur: purge % is not done deleting: clean it up after', p_purge_id;
  end if;

  -- The batch: by sequence, through the seals, which stay after a purge. Each step below uses
  -- an index for each id, so a batch costs the same however big the purge.
  drop table if exists auditeur_gone;
  create temp table auditeur_gone on commit drop as
    select s.sequence, s.event_id as id
    from auditeur_seals s
    where s.tenant_id = p_tenant and s.sequence >= p_from and s.sequence <@ listed
    order by s.sequence
    limit p_limit;

  select max(sequence) into last from auditeur_gone;

  if last is null then
    insert into auditeur_purge_steps (tenant_id, purge_id, step) values (p_tenant, p_purge_id, 'cleaned')
    on conflict do nothing;

    return jsonb_build_object('next', null, 'entries', '[]'::jsonb, 'subjects', '[]'::jsonb);
  end if;

  delete from auditeur_gone g
  where exists (select 1 from auditeur_events e where e.tenant_id = p_tenant and e.id = g.id);

  drop table if exists auditeur_gone_subjects;
  create temp table auditeur_gone_subjects on commit drop as
    select distinct r.subject_id
    from auditeur_gone g join auditeur_subject_refs r on r.tenant_id = p_tenant and r.event_id = g.id;

  delete from auditeur_subject_refs r using auditeur_gone g
  where r.tenant_id = p_tenant and r.event_id = g.id;
  delete from auditeur_idempotency k using auditeur_gone g
  where k.tenant_id = p_tenant and k.event_id = g.id;

  -- A write that already read one of these people's keys may be about to give them an entry.
  -- Such a person keeps their key, since that write gives them an entry, instead of being
  -- waited for: a transaction that writes for several people locks their keys one log() at a
  -- time, so waiting could deadlock with it.
  -- The keys locked here can only gain entries after this transaction, so the check below
  -- sees every entry: a key a write is using is never deleted.
  with locked as (
    select k.subject_id
    from auditeur_keys k join auditeur_gone_subjects g
      on k.tenant_id = p_tenant and k.scope = 'subject' and k.subject_id = g.subject_id
    where k.destroyed_at is null
    order by k.kid
    for update of k skip locked
  )
  delete from auditeur_gone_subjects g
  where g.subject_id not in (select subject_id from locked)
    and exists (
      select 1 from auditeur_keys k
      where k.tenant_id = p_tenant and k.scope = 'subject' and k.subject_id = g.subject_id
        and k.destroyed_at is null
    );

  -- Only people no remaining entry mentions.
  delete from auditeur_gone_subjects g
  where exists (
    select 1 from auditeur_subject_refs r where r.tenant_id = p_tenant and r.subject_id = g.subject_id
  );
  delete from auditeur_keys k using auditeur_gone g
  where k.tenant_id = p_tenant and k.event_id = g.id;
  delete from auditeur_keys k using auditeur_gone_subjects g
  where k.tenant_id = p_tenant and k.scope = 'subject' and k.subject_id = g.subject_id;

  delete from auditeur_subjects d using auditeur_gone_subjects g
  where d.tenant_id = p_tenant and d.subject_id = g.subject_id;

  return jsonb_build_object(
    'next', last + 1,
    'entries', (select coalesce(jsonb_agg(id), '[]'::jsonb) from auditeur_gone),
    'subjects', (select coalesce(jsonb_agg(subject_id), '[]'::jsonb) from auditeur_gone_subjects)
  );
end;
$$;
--> statement-breakpoint
-- Drops the partitions auditeur_purge found fully purged, in a short transaction of their own, and
-- marks the record's `deleted` step done, which lets auditeur_purge_cleanup start. p_partitions is
-- what auditeur_purge returned, [{ name, rows }], or [] when there is nothing to drop or a hold came
-- first. auditeur_purge checked every row of each against the record; a past month gains no rows
-- (entries are recorded now), so a month is dropped only if it still holds exactly that many
-- rows, all of this tenant. Returns { rows, partitions } dropped.
create function auditeur_drop_purged(p_tenant text, p_purge_id text, p_partitions jsonb)
returns jsonb
language plpgsql security definer as $$
declare
  item jsonb;
  part regclass;
  total bigint;
  others bigint;
  dropped bigint := 0;
  doomed regclass[] := '{}';
begin
  for item in select jsonb_array_elements(p_partitions) loop
    select c.oid::regclass into part
    from pg_inherits i join pg_class c on c.oid = i.inhrelid
    where i.inhparent = 'auditeur_events'::regclass and c.oid = to_regclass(item->>'name')
      and pg_get_expr(c.relpartbound, c.oid) <> 'DEFAULT';

    continue when part is null;

    execute format('select count(*), count(*) filter (where tenant_id <> $1) from %s', part)
      into total, others using p_tenant;

    continue when total = 0 or others > 0 or total <> (item->>'rows')::bigint;

    dropped := dropped + total;
    doomed := doomed || part;
  end loop;

  -- Checked first, dropped together: each drop locks the whole table until this transaction
  -- ends, so nothing slow comes after the first.
  foreach part in array doomed loop
    execute format('alter table auditeur_events detach partition %s', part);
    execute format('drop table %s', part);
  end loop;

  insert into auditeur_purge_steps (tenant_id, purge_id, step) values (p_tenant, p_purge_id, 'deleted')
  on conflict do nothing;

  return jsonb_build_object('rows', dropped, 'partitions', cardinality(doomed));
end;
$$;
--> statement-breakpoint
-- A function that runs as the owner must not look names up through the caller's search_path:
-- pin it to the schema the tables are in, found now, whether or not the names are qualified.
do $$
declare
  home text := (
    select ns.nspname from pg_class c join pg_namespace ns on ns.oid = c.relnamespace
    where c.oid = 'auditeur_events'::regclass
  );
begin
  execute format('alter function auditeur_purge(text, text) set search_path = pg_catalog, %I, pg_temp', home);
  execute format('alter function auditeur_drop_purged(text, text, jsonb) set search_path = pg_catalog, %I, pg_temp', home);
  execute format('alter function auditeur_purge_cleanup(text, text, bigint, int) set search_path = pg_catalog, %I, pg_temp', home);
  execute format('alter function auditeur_purge_ranges(text, text) set search_path = pg_catalog, %I, pg_temp', home);
end;
$$;
--> statement-breakpoint
create trigger auditeur_insert_only before update or delete on auditeur_events
  for each row execute function auditeur_refuse_change();
--> statement-breakpoint
create trigger auditeur_no_truncate before truncate on auditeur_events
  for each statement execute function auditeur_refuse_change();
--> statement-breakpoint
create trigger auditeur_insert_only before update or delete on auditeur_seals
  for each row execute function auditeur_refuse_change();
--> statement-breakpoint
create trigger auditeur_no_truncate before truncate on auditeur_seals
  for each statement execute function auditeur_refuse_change();
--> statement-breakpoint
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

-- With split storage, `storage` says which database this is: `app` or `log`.
insert into auditeur_meta (key, value) values
  ('schema_version', '1'),
  ('logging_started_at', to_char(clock_timestamp() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
on conflict (key) do nothing;