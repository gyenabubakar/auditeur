<script lang="ts">
  import type { TargetView } from 'auditeur';
  import { getAuditLogView } from './context.js';
  import { isRedacted } from './format.js';
  import Hidden from './audit-log-hidden.svelte';

  let { target }: { target: TargetView } = $props();

  const view = getAuditLogView();
</script>

{#if view.target}
  <bdi>{@render view.target(target)}</bdi>
{:else if isRedacted(target.name)}
  <span><bdi>{target.type}</bdi> <Hidden value={target.name} /></span>
{:else}
  <bdi>{target.name ?? `${target.type} ${target.id}`}</bdi>
{/if}
