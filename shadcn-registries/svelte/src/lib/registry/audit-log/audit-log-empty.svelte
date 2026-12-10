<script lang="ts">
  import { getAuditLogContext } from '@auditeur/svelte';
  import type { Snippet } from 'svelte';
  import { useText } from './text.js';

  /** Children replace the text shown when there are no entries. */
  let { children }: { children?: Snippet } = $props();

  const log = getAuditLogContext();
  const text = useText();
  const filtered = $derived(Object.keys(log.filter).length > 0);
</script>

{#if log.empty}
  <div class="text-muted-foreground rounded-md border border-dashed p-8 text-center text-sm">
    {#if children}
      {@render children()}
    {:else}
      {filtered ? text.empty.noMatch : text.empty.none}
    {/if}
  </div>
{/if}
