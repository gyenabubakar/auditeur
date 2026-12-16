<script lang="ts">
  import { getAuditLogContext } from '@auditeur/svelte';
  import type { ExportFormat } from '@auditeur/svelte';
  import { Button } from '$lib/components/ui/button/index.js';
  import { useText } from './text.js';

  let { format = 'csv' }: { format?: ExportFormat } = $props();

  const log = getAuditLogContext();
  const text = useText();
  let failed = $state(false);

  async function download(): Promise<void> {
    failed = false;

    try {
      const file = await log.export(format);
      const link = document.createElement('a');

      link.href = URL.createObjectURL(file);
      link.download = `audit-log-${new Date().toISOString().slice(0, 10)}.${format}`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href));
    } catch {
      failed = true;
    }
  }
</script>

{#if log.canExport}
  <Button variant="outline" disabled={log.exporting} onclick={download}>
    {text.export.button(format)}
  </Button>
  {#if failed}
    <span role="alert" class="text-destructive self-center text-sm">{text.export.failed}</span>
  {/if}
{/if}
