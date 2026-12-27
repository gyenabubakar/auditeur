<script lang="ts">
  import { getAuditStreamsContext } from '@auditeur/svelte';
  import { Badge } from '$lib/components/ui/badge/index.js';
  import { Button } from '$lib/components/ui/button/index.js';
  import * as Table from '$lib/components/ui/table/index.js';
  import { getAuditStreamsView } from './context.js';
  import { destinationLabel, useText } from './text.js';

  const streams = getAuditStreamsContext();
  const view = getAuditStreamsView();
  const text = useText();
  const labels = $derived(text.list);
  const rows = $derived(
    streams.streams.map((stream) => ({
      id: stream.streamId,
      stream,
      test: streams.tests[stream.streamId],
      busy: streams.busy.includes(stream.streamId),
    })),
  );
  /** The stream whose Remove button has been pressed once. */
  let confirming = $state<string | null>(null);

  function remove(id: string): void {
    if (confirming !== id) {
      confirming = id;
      return;
    }

    confirming = null;
    void streams.remove(id);
  }
</script>

{#if streams.loaded && streams.streams.length === 0}
  <p class="text-muted-foreground text-sm">{labels.empty}</p>
{:else if streams.streams.length > 0}
  <Table.Root aria-label={labels.label}>
    <Table.Header>
      <Table.Row>
        <Table.Head scope="col" class="text-start">{labels.destination}</Table.Head>
        <Table.Head scope="col" class="text-start">{labels.filter}</Table.Head>
        <Table.Head scope="col" class="text-start">{labels.status}</Table.Head>
        <Table.Head scope="col" class="text-start">{labels.lastDelivery}</Table.Head>
        <Table.Head scope="col"><span class="sr-only">{labels.actions}</span></Table.Head>
      </Table.Row>
    </Table.Header>
    <Table.Body>
      {#each rows as { id, stream, test, busy } (id)}
        <Table.Row>
          <Table.Cell class="font-medium">{destinationLabel(text, stream.destinationType)}</Table.Cell>
          <Table.Cell>
            {#if stream.filter}<code class="text-xs" dir="ltr">{stream.filter}</code>{:else}{labels.allEntries}{/if}
          </Table.Cell>
          <Table.Cell>
            <Badge
              variant={stream.status === 'failing' ? 'destructive' : 'secondary'}
              class={stream.status === 'failing' ? 'text-red-700 dark:text-red-300' : ''}
            >
              {text.status[stream.status]}
            </Badge>
          </Table.Cell>
          <Table.Cell>
            {#if stream.lastDeliveredAt}
              <time datetime={stream.lastDeliveredAt}>
                {new Date(stream.lastDeliveredAt).toLocaleString(view.locale)}
              </time>
            {:else}
              {labels.never}
            {/if}
          </Table.Cell>
          <Table.Cell>
            <div class="flex flex-wrap items-center justify-end gap-2">
              {#if test}
                <span role="status" class={['text-sm', !test.ok && 'text-destructive']}>
                  {test.ok ? labels.testSent : test.error}
                </span>
              {/if}
              <Button
                variant="outline"
                size="sm"
                disabled={busy}
                onclick={() => streams.test(id)}
              >
                {labels.test}
              </Button>
              {#if stream.status === 'paused'}
                <Button variant="outline" size="sm" disabled={busy} onclick={() => streams.resume(id)}>
                  {labels.resume}
                </Button>
              {:else}
                <Button variant="outline" size="sm" disabled={busy} onclick={() => streams.pause(id)}>
                  {labels.pause}
                </Button>
              {/if}
              <Button
                variant={confirming === id ? 'destructive' : 'ghost'}
                size="sm"
                disabled={busy}
                onclick={() => remove(id)}
                onblur={() => confirming === id && (confirming = null)}
              >
                {confirming === id ? labels.confirmRemove : labels.remove}
              </Button>
            </div>
          </Table.Cell>
        </Table.Row>
      {/each}
    </Table.Body>
  </Table.Root>
{/if}

{#if streams.error && streams.failedOn !== 'new'}
  <p role="alert" class="text-destructive text-sm">{streams.error.message}</p>
{/if}
