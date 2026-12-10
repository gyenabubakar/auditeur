<script lang="ts">
  import { getAuditLogContext } from '@auditeur/svelte';
  import { isRedacted, valueText } from './format.js';
  import { useText } from './text.js';
  import Hidden from './audit-log-hidden.svelte';

  const log = getAuditLogContext();
  const text = useText();
  const changes = $derived(log.selected?.changes ?? null);

  function sideOf(side: unknown, field: string): unknown {
    return typeof side === 'object' && side !== null ? (side as Record<string, unknown>)[field] : undefined;
  }
</script>

{#snippet value(given: unknown)}
  {#if isRedacted(given)}
    <Hidden value={given} />
  {:else if given !== undefined}
    <code class="text-xs break-all">{valueText(given)}</code>
  {/if}
{/snippet}

{#if changes && changes.fields.length > 0}
  <table class="w-full text-sm">
    <thead class="text-muted-foreground text-left">
      <tr>
        <th scope="col" class="py-1 pr-3 font-medium">{text.diff.field}</th>
        <th scope="col" class="py-1 pr-3 font-medium">{text.diff.before}</th>
        <th scope="col" class="py-1 font-medium">{text.diff.after}</th>
      </tr>
    </thead>
    <tbody>
      {#each changes.fields as field (field)}
        <tr class="border-t align-top">
          <th scope="row" class="py-1.5 pr-3 text-left font-mono text-xs font-normal">{field}</th>
          <td class="py-1.5 pr-3 text-muted-foreground">
            {@render value(sideOf(changes.before, field))}
          </td>
          <td class="py-1.5">{@render value(sideOf(changes.after, field))}</td>
        </tr>
      {/each}
    </tbody>
  </table>
{/if}
