<script lang="ts">
  import type { AuditEntryDTO } from 'auditeur';
  import { Badge } from '#lib/components/ui/badge/index.js';
  import { getAuditLogView } from './context.js';
  import type { Field } from './context.js';
  import { countryName, formatTime, isRedacted, sideOf, valueText } from './format.js';
  import { useText } from './text.js';
  import Actor from './audit-log-actor.svelte';
  import Hidden from './audit-log-hidden.svelte';
  import Parts from './audit-log-parts.svelte';
  import Target from './audit-log-target.svelte';
  import User from './audit-log-user.svelte';

  let { entry, field }: { entry: AuditEntryDTO; field: Field } = $props();

  const view = getAuditLogView();
  const text = useText();
</script>

{#snippet value(given: unknown)}
  {#if isRedacted(given)}
    <Hidden value={given} />
  {:else if given !== undefined && given !== null}
    <bdi>{valueText(given)}</bdi>
  {/if}
{/snippet}

{#if field === 'occurredAt' || field === 'recordedAt'}
  <time class="whitespace-nowrap tabular-nums" datetime={entry[field]}>
    {formatTime(entry[field], view.locale)}
  </time>
{:else if field === 'actor'}
  <Actor actor={entry.actor} />
{:else if field === 'action'}
  <span title={entry.action}>{entry.label}</span>
{:else if field === 'changes'}
  {#each entry.changes?.fields ?? [] as changed, index (changed)}
    {#if index > 0}<span class="text-muted-foreground">, </span>{/if}
    <bdi class="font-mono text-xs">{changed}</bdi>
    <span class="text-muted-foreground"
      >{@render value(sideOf(entry.changes?.before, changed))}
      <span class="inline-block rtl:-scale-x-100" aria-hidden="true">→</span></span
    >
    {@render value(sideOf(entry.changes?.after, changed))}
  {/each}
{:else if field === 'country'}
  {#if entry.origin?.country}{countryName(entry.origin.country, view.locale)}{/if}
{:else if field === 'requestId'}
  {#if entry.requestId}<code class="text-xs" dir="ltr">{entry.requestId}</code>{/if}
{:else if field === 'description'}
  <Parts parts={entry.description} />
{:else if field === 'outcome'}
  <Badge
    variant={entry.outcome === 'denied' ? 'destructive' : 'secondary'}
    class={entry.outcome === 'denied' ? 'text-red-700 dark:text-red-300' : ''}
  >
    {text.outcome[entry.outcome]}
  </Badge>
{:else if field === 'target'}
  {#if entry.target}<Target target={entry.target} />{/if}
{:else if entry.affectedUser}
  <User user={entry.affectedUser} />
{/if}
