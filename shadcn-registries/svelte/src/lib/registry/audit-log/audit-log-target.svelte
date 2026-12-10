<script lang="ts">
  import type { TargetView } from 'auditeur';
  import { getAuditLogView } from './context.js';
  import { isRedacted } from './format.js';
  import Hidden from './audit-log-hidden.svelte';

  let { target }: { target: TargetView } = $props();

  const view = getAuditLogView();
</script>

{#if view.target}
  {@render view.target(target)}
{:else if isRedacted(target.name)}
  <span>{target.type} <Hidden value={target.name} /></span>
{:else}
  <span>{target.name ?? `${target.type} ${target.id}`}</span>
{/if}
