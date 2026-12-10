<script lang="ts">
  import type { AuditEntryDTO } from 'auditeur';
  import { Badge } from '#lib/components/ui/badge/index.js';
  import { getAuditLogView } from './context.js';
  import type { Field } from './context.js';
  import { formatTime } from './format.js';
  import { useText } from './text.js';
  import Actor from './audit-log-actor.svelte';
  import Parts from './audit-log-parts.svelte';
  import Target from './audit-log-target.svelte';
  import User from './audit-log-user.svelte';

  let { entry, field }: { entry: AuditEntryDTO; field: Field } = $props();

  const view = getAuditLogView();
  const text = useText();
</script>

{#if field === 'occurredAt' || field === 'recordedAt'}
  <time class="whitespace-nowrap tabular-nums" datetime={entry[field]}>
    {formatTime(entry[field], view.locale)}
  </time>
{:else if field === 'actor'}
  <Actor actor={entry.actor} />
{:else if field === 'action'}
  <code class="text-xs">{entry.action}</code>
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
