<script lang="ts">
  import { getAuditLogContext } from '@auditeur/svelte';
  import { Skeleton } from '$lib/components/ui/skeleton/index.js';
  import { useText } from './text.js';

  const log = getAuditLogContext();
  const text = useText();
</script>

{#if log.loading && !log.loaded}
  <div class="flex flex-col gap-2" role="status">
    <span class="sr-only">{text.loading}</span>
    {#each { length: 6 }, index (index)}
      <Skeleton class="h-10 w-full" aria-hidden="true" />
    {/each}
  </div>
{/if}
