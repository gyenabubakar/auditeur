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
  <AuditLog.Toolbar>
    <AuditLog.Filter />
    <AuditLog.Presets>
      <AuditLog.Preset question="Everything API keys did" filter="actor_type:api_key" />
    </AuditLog.Presets>
    <AuditLog.Export format="csv" />
  </AuditLog.Toolbar>

  <AuditLog.Skeleton />
  <AuditLog.Table>
    <AuditLog.Column field="occurredAt" />
    <AuditLog.Column field="actor" />
    <AuditLog.Column field="description" />
    <AuditLog.Column field="outcome" />
  </AuditLog.Table>

  <AuditLog.Detail />
  <AuditLog.Empty />
  <AuditLog.Pagination />
</AuditLog.Root>
