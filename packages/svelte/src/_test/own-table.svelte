<script lang="ts">
  import { untrack } from 'svelte';
  import { AuditLogRows } from '~/audit-log-rows.svelte.ts';
  import type { AuditLogState } from '~/audit-log.svelte.ts';

  // A table of an app's own: no blocks, no shadcn.
  let { log }: { log: AuditLogState } = $props();

  // One set of rows for the log given first.
  const rows = new AuditLogRows(untrack(() => log));
</script>

<table>
  <thead style="position: sticky; top: 0; height: 40px; background: white">
    <tr><th>Entry</th></tr>
  </thead>
  <tbody {@attach rows.attach}>
    {#if rows.before > 0}<tr style:height="{rows.before}px"></tr>{/if}
    {#each rows.items as row (row.key)}
      <tr style="height: 40px" data-index={row.index} {@attach rows.measure}>
        <td>{row.entry.id}</td>
      </tr>
    {/each}
    {#if rows.after > 0}<tr style:height="{rows.after}px"></tr>{/if}
  </tbody>
</table>
