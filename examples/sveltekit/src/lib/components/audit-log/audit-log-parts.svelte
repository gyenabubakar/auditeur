<script lang="ts">
  import type { Description } from 'auditeur';
  import { valueText } from './format.js';
  import Actor from './audit-log-actor.svelte';
  import Hidden from './audit-log-hidden.svelte';
  import Target from './audit-log-target.svelte';
  import User from './audit-log-user.svelte';

  let { parts }: { parts: Description } = $props();
</script>

<span>
  {#each parts as part, index (index)}
    {#if part.kind === 'text'}
      {part.text}
    {:else if part.kind === 'actor'}
      <Actor actor={part.actor} />
    {:else if part.kind === 'user'}
      <User user={part.user} />
    {:else if part.kind === 'target'}
      <Target target={part.target} />
    {:else if part.kind === 'value'}
      <span class="font-medium">{valueText(part.value)}</span>
    {:else}
      <Hidden value={{ $redacted: part.reason }} />
    {/if}
  {/each}
</span>
