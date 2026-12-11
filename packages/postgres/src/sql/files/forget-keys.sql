  delete from {{keys}} k using auditeur_gone g
  where k.tenant_id = p_tenant and k.event_id = g.id;
  delete from {{keys}} k using auditeur_gone_subjects g
  where k.tenant_id = p_tenant and k.scope = 'subject' and k.subject_id = g.subject_id;
