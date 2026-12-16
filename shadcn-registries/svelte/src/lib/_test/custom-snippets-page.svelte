<script lang="ts">
  import type { AuditSource } from 'auditeur';
  import * as AuditLog from '$lib/registry/audit-log/index.js';

  let { source }: { source: AuditSource } = $props();
</script>

<AuditLog.Root {source}>
  {#snippet user(view)}<a href="#user">custom user {view.id}</a>{/snippet}
  {#snippet target(view)}<a href="#target">custom target {view.id}</a>{/snippet}
  <AuditLog.Table>
    <AuditLog.Column field="target" />
    <AuditLog.Column field="affectedUser" />
    <AuditLog.Column field="changes" />
  </AuditLog.Table>
</AuditLog.Root>
