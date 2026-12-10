<script lang="ts">
  import { getAuditLogContext } from '@auditeur/svelte';
  import { Button } from '$lib/components/ui/button/index.js';
  import { useText } from './text.js';

  const log = getAuditLogContext();
  const text = useText();
</script>

{#if log.entries.length > 0}
  <div class="flex items-center justify-between gap-3 text-sm">
    <span class="text-muted-foreground" aria-live="polite">
      {text.pagination.loaded(log.entries.length)}
    </span>
    {#if log.hasMore}
      <Button variant="outline" size="sm" disabled={log.loading} onclick={() => log.loadMore()}>
        {text.pagination.more}
      </Button>
    {/if}
  </div>
{/if}
