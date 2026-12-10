<script lang="ts">
  import type { AuditTranslation } from '@auditeur/svelte/translations';
  import type { AuditSource } from 'auditeur';
  import * as AuditLog from '$lib/registry/audit-log/index.js';

  interface Props {
    source: AuditSource;
    locale?: string;
    translation?: AuditTranslation;
  }

  let { source, locale, translation }: Props = $props();
</script>

<AuditLog.Root {source} {locale} {...translation ? { translation } : {}}>
  <AuditLog.Table>
    <AuditLog.Column field="occurredAt" />
    <AuditLog.Column field="recordedAt" />
    <AuditLog.Column field="actor" header="By" />
    <AuditLog.Column field="action" />
    <AuditLog.Column field="description" />
    <AuditLog.Column field="outcome" />
    <AuditLog.Column field="target" />
    <AuditLog.Column field="affectedUser" />
    <AuditLog.Column field="changes" />
    <AuditLog.Column field="country" />
    <AuditLog.Column field="requestId" />
    <AuditLog.Column header="Entry" width="6rem">
      {#snippet cell(entry)}<span data-testid="entry-id">{entry.id.slice(-6)}</span>{/snippet}
    </AuditLog.Column>
  </AuditLog.Table>
  <AuditLog.Detail />
</AuditLog.Root>
