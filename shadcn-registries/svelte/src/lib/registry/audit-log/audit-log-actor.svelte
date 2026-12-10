<script lang="ts">
  import type { ActorView } from 'auditeur';
  import { getAuditLogView } from './context.js';
  import { useText } from './text.js';
  import User from './audit-log-user.svelte';

  let { actor }: { actor: ActorView } = $props();

  const view = getAuditLogView();
  const text = useText();
</script>

{#if actor.type === 'user'}
  <User user={actor.user} />
{:else if view.actor}
  {@render view.actor(actor)}
{:else if actor.type === 'api_key'}
  <span>
    {actor.key.name ?? actor.key.prefix ?? text.actor.apiKey}
    <span class="text-muted-foreground">{text.actor.issuedBy}</span>
    <User user={actor.issuedBy} />
  </span>
{:else if actor.type === 'impersonation'}
  <span>
    <User user={actor.operator} />
    <span class="text-muted-foreground">{text.actor.impersonating}</span>
    <User user={actor.subject} />
  </span>
{:else if actor.type === 'agent'}
  <span>
    {actor.name}
    {#if actor.onBehalfOf}
      <span class="text-muted-foreground">{text.actor.onBehalfOf}</span>
      <User user={actor.onBehalfOf} />
    {/if}
  </span>
{:else if actor.type === 'system'}
  <span>{actor.name}</span>
{:else}
  <span class="text-muted-foreground">{text.actor.anonymous}</span>
{/if}
