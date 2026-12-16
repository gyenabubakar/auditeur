  -- A write that already read one of these people's keys may be about to give them an entry.
  -- Such a person keeps their key, since that write gives them an entry, instead of being
  -- waited for: a transaction that writes for several people locks their keys one log() at a
  -- time, so waiting could deadlock with it.
  -- The keys locked here can only gain entries after this transaction, so the check below
  -- sees every entry: a key a write is using is never deleted.
  with locked as (
    select k.subject_id
    from {{keys}} k join auditeur_gone_subjects g
      on k.tenant_id = p_tenant and k.scope = 'subject' and k.subject_id = g.subject_id
    where k.destroyed_at is null
    order by k.kid
    for update of k skip locked
  )
  delete from auditeur_gone_subjects g
  where g.subject_id not in (select subject_id from locked)
    and exists (
      select 1 from {{keys}} k
      where k.tenant_id = p_tenant and k.scope = 'subject' and k.subject_id = g.subject_id
        and k.destroyed_at is null
    );
