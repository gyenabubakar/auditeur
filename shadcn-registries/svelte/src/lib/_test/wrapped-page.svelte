<script lang="ts">
  import type { AuditSource } from 'auditeur';
  import AuditLogPage from './audit-log-page.svelte';

  /** `class` is the wrapper's, such as a box that scrolls. */
  let { source, class: wrapper }: { source: AuditSource; class: string } = $props();
</script>

<div class={wrapper} data-testid="wrapper">
  <AuditLogPage {source} />
</div>
