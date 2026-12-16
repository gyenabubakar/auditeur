<script lang="ts">
  import { getAuditLogContext } from '@auditeur/svelte';
  import { useText } from './text.js';

  const log = getAuditLogContext();
  const text = useText();
  const count = $derived(text.pagination.loaded(log.entries.length));
</script>

<!--
  The table loads the next page as its end comes into view, from scrolling or from the arrow
  keys. The count shows once the last page is in: shown earlier, each page would push it down.
-->
{#if log.entries.length > 0}
  {#if log.hasMore}
    <span class="sr-only" aria-live="polite">{count}</span>
  {:else}
    <p class="text-muted-foreground text-sm" aria-live="polite">{count}</p>
  {/if}
{/if}
