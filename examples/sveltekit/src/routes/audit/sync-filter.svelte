<script lang="ts">
  import { syncFilterWithUrl } from '@auditeur/svelte/kit';

  // Inside AuditLog.Root: keeps the filter in the address, so a question can be shared as a link.
  syncFilterWithUrl();
</script>
