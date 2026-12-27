<script lang="ts">
  import { getAuditLogContext } from '@auditeur/svelte';
  import { isRedacted, sideOf, valueText } from './format.js';
  import { useText } from './text.js';
  import Hidden from './audit-log-hidden.svelte';

  const log = getAuditLogContext();
  const text = useText();
  const changes = $derived(log.selected?.changes ?? null);
</script>

{#snippet value(given: unknown)}
  {#if isRedacted(given)}
    <Hidden value={given} />
  {:else if given !== undefined}
    <code class="text-xs break-all" dir="auto">{valueText(given)}</code>
  {/if}
{/snippet}

{#if changes && changes.fields.length > 0}
  <table class="w-full text-sm">
    <thead class="text-muted-foreground text-start">
      <tr>
        <th scope="col" class="py-1 pe-3 text-start font-medium">{text.diff.field}</th>
        <th scope="col" class="py-1 pe-3 text-start font-medium">{text.diff.before}</th>
        <th scope="col" class="py-1 text-start font-medium">{text.diff.after}</th>
      </tr>
    </thead>
    <tbody>
      {#each changes.fields as field (field)}
        <tr class="border-t align-top">
          <th scope="row" class="py-1.5 pe-3 text-start font-mono text-xs font-normal">
            <bdi>{field}</bdi>
          </th>
          <td class="py-1.5 pe-3 text-muted-foreground">
            {@render value(sideOf(changes.before, field))}
          </td>
          <td class="py-1.5">{@render value(sideOf(changes.after, field))}</td>
        </tr>
      {/each}
    </tbody>
  </table>
{/if}
