  -- A write that already read one of these people's keys may be about to give them an entry.
  -- Waiting for it here, before the check below, makes the check see that entry: a key a write
  -- is using is never deleted.
  perform 1
  from {{keys}} k join auditeur_gone_subjects g
    on k.tenant_id = p_tenant and k.scope = 'subject' and k.subject_id = g.subject_id
  where k.destroyed_at is null
  order by k.kid
  for update of k;
