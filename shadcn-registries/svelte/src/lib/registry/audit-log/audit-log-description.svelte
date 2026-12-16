<script lang="ts">
  import { getAuditLogContext } from '@auditeur/svelte';
  import Parts from './audit-log-parts.svelte';

  const log = getAuditLogContext();
</script>

{#if log.selected}
  <Parts parts={log.selected.description} />
{/if}
