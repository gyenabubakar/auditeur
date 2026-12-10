<script lang="ts">
  import { getAuditLogContext } from '@auditeur/svelte';
  import { createVirtualizer } from '@tanstack/svelte-virtual';
  import { tick, untrack } from 'svelte';
  import type { Snippet } from 'svelte';
  import { Button } from '$lib/components/ui/button/index.js';
  import * as Table from '$lib/components/ui/table/index.js';
  import { setColumns } from './context.js';
  import type { ColumnSpec } from './context.js';
  import { useText } from './text.js';
  import { Registry } from '../audit-shared/registry.svelte.js';
  import Cell from './audit-log-cell.svelte';

  let { children }: { children?: Snippet } = $props();

  const log = getAuditLogContext();
  const text = useText();
  const columns = new Registry<ColumnSpec>();

  setColumns(columns.add);

  let scroller = $state<HTMLDivElement | null>(null);
  /** The row that takes the Tab key: one row at a time, moved with the arrow keys. */
  let active = $state(0);

  // Only the rows in view, and a few around them, are in the page, so long lists stay fast.
  const virtualizer = createVirtualizer<HTMLDivElement, HTMLTableRowElement>({
    count: 0,
    getScrollElement: () => scroller,
    estimateSize: () => 48,
    overscan: 8,
    getItemKey: (index) => log.entries[index]?.id ?? index,
  });

  // The virtualizer is a store that changes on every scroll and measure, so it is read
  // untracked where it is only called: else each call would run its own effect again.
  function virtual() {
    return untrack(() => $virtualizer);
  }

  $effect(() => {
    const count = log.entries.length;

    virtual().setOptions({ count });
  });

  $effect(() => {
    if (active >= log.entries.length) active = Math.max(0, log.entries.length - 1);
  });

  const rows = $derived($virtualizer.getVirtualItems());
  const before = $derived(rows[0]?.start ?? 0);
  const after = $derived($virtualizer.getTotalSize() - (rows.at(-1)?.end ?? 0));

  /** Scrolls the row into view, and focuses it once the virtualizer has rendered it. */
  async function focusRow(index: number): Promise<void> {
    active = Math.min(Math.max(index, 0), log.entries.length - 1);
    virtual().scrollToIndex(active);

    for (let frame = 0; frame < 10; frame++) {
      await tick();

      const row = scroller?.querySelector<HTMLElement>(`[data-index="${active}"]`);

      if (row) return row.focus();

      await new Promise(requestAnimationFrame);
    }
  }

  function onkeydown(event: KeyboardEvent, index: number): void {
    const moves: Record<string, number> = {
      ArrowDown: index + 1,
      ArrowUp: index - 1,
      Home: 0,
      End: log.entries.length - 1,
    };
    const next = moves[event.key];

    if (next !== undefined) {
      event.preventDefault();
      void focusRow(next);
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      log.select(log.entries[index] ?? null);
    }
  }
</script>

{@render children?.()}

<div bind:this={scroller} class="max-h-[36rem] overflow-auto rounded-md border">
  <Table.Root aria-label={text.table.label} aria-rowcount={log.entries.length + 1}>
    <Table.Header class="bg-background sticky top-0 z-10">
      <Table.Row aria-rowindex={1}>
        {#each columns.items as column (column)}
          <Table.Head scope="col">{text.columns[column.field]}</Table.Head>
        {/each}
      </Table.Row>
    </Table.Header>
    <Table.Body>
      {#if log.error}
        <Table.Row>
          <Table.Cell colspan={columns.items.length} class="py-6">
            <div role="alert" class="flex items-center gap-3">
              <span class="text-destructive">{log.error.message}</span>
              <Button variant="outline" size="sm" onclick={() => log.refresh()}>
                {text.table.retry}
              </Button>
            </div>
          </Table.Cell>
        </Table.Row>
      {:else}
        {#if before > 0}
          <tr aria-hidden="true" style:height="{before}px"></tr>
        {/if}
        {#each rows as row (row.key)}
          {@const entry = log.entries[row.index]}
          {#if entry}
            <Table.Row
              data-index={row.index}
              data-entry-id={entry.id}
              aria-rowindex={row.index + 2}
              aria-selected={log.selected?.id === entry.id}
              tabindex={row.index === active ? 0 : -1}
              class="cursor-pointer"
              onclick={() => {
                active = row.index;
                log.select(entry);
              }}
              onkeydown={(event: KeyboardEvent) => onkeydown(event, row.index)}
              {@attach (node: HTMLTableRowElement) => virtual().measureElement(node)}
            >
              {#each columns.items as column (column)}
                <Table.Cell class="align-top whitespace-normal">
                  {#if column.cell}
                    {@render column.cell(entry)}
                  {:else}
                    <Cell {entry} field={column.field} />
                  {/if}
                </Table.Cell>
              {/each}
            </Table.Row>
          {/if}
        {/each}
        {#if after > 0}
          <tr aria-hidden="true" style:height="{after}px"></tr>
        {/if}
      {/if}
    </Table.Body>
  </Table.Root>
</div>
