<script lang="ts">
  import type { ActorView } from 'auditeur';
  import { useText } from './text.js';
  import User from './audit-log-user.svelte';

  let { actor }: { actor: ActorView } = $props();

  const text = useText();
</script>

{#if actor.type === 'user'}
  <User user={actor.user} />
{:else if actor.type === 'api_key'}
  <span>
    <bdi>{actor.key.name ?? actor.key.prefix ?? text.actor.apiKey}</bdi>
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
    <bdi>{actor.name}</bdi>
    {#if actor.onBehalfOf}
      <span class="text-muted-foreground">{text.actor.onBehalfOf}</span>
      <User user={actor.onBehalfOf} />
    {/if}
  </span>
{:else if actor.type === 'system'}
  <bdi>{actor.name}</bdi>
{:else}
  <span class="text-muted-foreground">{text.actor.anonymous}</span>
{/if}
