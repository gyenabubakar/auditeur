<script lang="ts">
  import { getAuditLogContext } from '@auditeur/svelte';
  import XIcon from '@lucide/svelte/icons/x';
  import { formatFilter } from 'auditeur/filter';
  import { Badge } from '#lib/components/ui/badge/index.js';
  import { Button } from '#lib/components/ui/button/index.js';
  import * as Sheet from '#lib/components/ui/sheet/index.js';
  import { getAuditLogView } from './context.js';
  import { formatTime, isRedacted } from './format.js';
  import { useText } from './text.js';
  import Actor from './audit-log-actor.svelte';
  import Diff from './audit-log-diff.svelte';
  import Hidden from './audit-log-hidden.svelte';
  import Parts from './audit-log-parts.svelte';
  import Target from './audit-log-target.svelte';
  import User from './audit-log-user.svelte';

  const log = getAuditLogContext();
  const view = getAuditLogView();
  const text = useText();
  const labels = $derived(text.detail);
  const direction = $derived(view.translation.direction ?? 'ltr');

  /**
   * The entry last shown: it stays in the sheet while the sheet slides closed, and its row gets
   * the focus back once it has.
   */
  let shown = $state.raw<typeof log.selected>(null);
  const entry = $derived(log.selected ?? shown);

  $effect.pre(() => {
    if (log.selected) shown = log.selected;
  });

  function close(): void {
    log.select(null);
  }

  function focusRow(event: Event): void {
    event.preventDefault();

    if (shown === null) return;

    document.querySelector<HTMLElement>(`[data-entry-id="${CSS.escape(shown.id)}"]`)?.focus();
  }

  /** Metadata as JSON, with hidden values as their label, as everywhere else. */
  function metadataText(metadata: Record<string, unknown>): string {
    return JSON.stringify(metadata, labelHidden, 2);
  }

  function labelHidden(_key: string, value: unknown): unknown {
    return isRedacted(value) ? `[${text.hidden[value.$redacted]}]` : value;
  }

  function sameRequest(requestId: string): void {
    log.select(null);
    void log.setFilter(formatFilter({ requestId: [requestId] }));
  }
</script>

{#snippet hidden(value: unknown)}
  {#if isRedacted(value)}
    <Hidden {value} />
  {:else if value !== null && value !== undefined}
    {String(value)}
  {/if}
{/snippet}

<Sheet.Root open={log.selected !== null} onOpenChange={(open) => !open && close()}>
  <!-- The sheet is portalled out of the root, so it takes the direction again. -->
  <Sheet.Content
    side={direction === 'rtl' ? 'left' : 'right'}
    dir={direction}
    showCloseButton={false}
    class="w-full overflow-y-auto sm:max-w-xl"
    onCloseAutoFocus={focusRow}
  >
    <Sheet.Close>
      {#snippet child({ props })}
        <Button variant="ghost" size="icon-sm" class="absolute end-4 top-4" {...props}>
          <XIcon />
          <span class="sr-only">{labels.close}</span>
        </Button>
      {/snippet}
    </Sheet.Close>
    {#if entry}
      <Sheet.Header class="pe-12">
        <Sheet.Title class="flex flex-wrap items-baseline gap-x-2">
          {entry.label}
          <code class="text-muted-foreground text-xs font-normal" dir="ltr">{entry.action}</code>
        </Sheet.Title>
        <Sheet.Description>
          <Parts parts={entry.description} />
        </Sheet.Description>
      </Sheet.Header>

      <dl class="grid grid-cols-[8rem_1fr] gap-x-4 gap-y-3 px-4 text-sm">
        <dt class="text-muted-foreground">{labels.occurredAt}</dt>
        <dd><time datetime={entry.occurredAt}>{formatTime(entry.occurredAt, view.locale)}</time></dd>

        <dt class="text-muted-foreground">{labels.recordedAt}</dt>
        <dd><time datetime={entry.recordedAt}>{formatTime(entry.recordedAt, view.locale)}</time></dd>

        <dt class="text-muted-foreground">{labels.outcome}</dt>
        <dd>
          <Badge
            variant={entry.outcome === 'denied' ? 'destructive' : 'secondary'}
            class={entry.outcome === 'denied' ? 'text-red-700 dark:text-red-300' : ''}
          >
            {text.outcome[entry.outcome]}
          </Badge>
        </dd>

        {#if entry.denialReason}
          <dt class="text-muted-foreground">{labels.reason}</dt>
          <dd>{entry.denialReason}</dd>
        {/if}

        <dt class="text-muted-foreground">{labels.actor}</dt>
        <dd><Actor actor={entry.actor} /></dd>

        {#if entry.affectedUser}
          <dt class="text-muted-foreground">{labels.affectedUser}</dt>
          <dd><User user={entry.affectedUser} /></dd>
        {/if}

        {#if entry.target}
          <dt class="text-muted-foreground">{labels.target}</dt>
          <dd><Target target={entry.target} /></dd>
        {/if}

        {#if entry.origin}
          <dt class="text-muted-foreground">{labels.origin}</dt>
          <dd class="flex flex-col gap-0.5">
            <span>{@render hidden(entry.origin.ip)} {entry.origin.country ?? ''}</span>
            <span class="text-muted-foreground text-xs">{@render hidden(entry.origin.userAgent)}</span>
          </dd>
        {/if}

        {#if entry.requestId}
          {@const requestId = entry.requestId}
          <dt class="text-muted-foreground">{labels.request}</dt>
          <dd>
            <Button
              variant="link"
              class="h-auto p-0 font-mono"
              title={labels.sameRequest}
              aria-label="{labels.sameRequest}: {requestId}"
              onclick={() => sameRequest(requestId)}
            >
              {requestId}
            </Button>
          </dd>
        {/if}

        <dt class="text-muted-foreground">{labels.seal}</dt>
        <dd>
          {entry.seal ? labels.sealed(entry.seal.sequence, formatTime(entry.seal.sealedAt, view.locale)) : labels.unsealed}
        </dd>
      </dl>

      {#if entry.changes && entry.changes.fields.length > 0}
        <section class="flex flex-col gap-2 px-4">
          <h3 class="text-sm font-medium">{labels.changes}</h3>
          <Diff />
        </section>
      {/if}

      {#if Object.keys(entry.metadata).length > 0}
        <section class="flex flex-col gap-2 px-4 pb-4">
          <h3 class="text-sm font-medium">{labels.metadata}</h3>
          <pre class="bg-muted overflow-x-auto rounded-md p-3 text-xs">{metadataText(entry.metadata)}</pre>
        </section>
      {/if}
    {/if}
  </Sheet.Content>
</Sheet.Root>
