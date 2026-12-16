<script lang="ts">
  import { getAuditStreamsContext } from '@auditeur/svelte';
  import { getAuditStreamsView } from './context.js';
  import { destinationLabel, useText } from './text.js';

  const streams = getAuditStreamsContext();
  const view = getAuditStreamsView();
  const text = useText();
  const failing = $derived(streams.streams.filter((stream) => stream.status === 'failing'));
</script>

{#if streams.streams.length > 0}
  <div class="flex flex-col gap-2" role="status">
    {#if failing.length === 0}
      <p class="text-muted-foreground text-sm">
        {streams.streams.every((stream) => stream.status === 'active')
          ? text.health.healthy
          : text.health.paused}
      </p>
    {/if}
    {#each failing as stream (stream.streamId)}
      <div class="border-destructive/40 flex flex-col gap-1 rounded-md border p-3 text-sm">
        <p class="font-medium">
          {text.health.failing(destinationLabel(text, stream.destinationType), stream.failures)}
        </p>
        {#if stream.lastError}
          <p class="text-destructive break-words">{stream.lastError}</p>
        {/if}
        {#if stream.nextAttemptAt}
          <p class="text-muted-foreground">
            {text.health.nextTry}:
            <time datetime={stream.nextAttemptAt}>
              {new Date(stream.nextAttemptAt).toLocaleString(view.locale)}
            </time>
          </p>
        {/if}
      </div>
    {/each}
  </div>
{/if}
