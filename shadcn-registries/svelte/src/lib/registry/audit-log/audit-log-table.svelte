<script lang="ts">
  import { AuditLogRows, getAuditLogContext } from '@auditeur/svelte';
  import CircleAlert from '@lucide/svelte/icons/circle-alert';
  import ScrollText from '@lucide/svelte/icons/scroll-text';
  import SearchX from '@lucide/svelte/icons/search-x';
  import { tick } from 'svelte';
  import type { Snippet } from 'svelte';
  import { Button } from '$lib/components/ui/button/index.js';
  import { Skeleton } from '$lib/components/ui/skeleton/index.js';
  import * as Table from '$lib/components/ui/table/index.js';
  import { setColumns } from './context.js';
  import type { ColumnSpec, Field } from './context.js';
  import { useText } from './text.js';
  import { Registry } from '../audit-shared/registry.svelte.js';
  import Cell from './audit-log-cell.svelte';

  /** A message in place of the rows: no entries, or an error. */
  interface Panel {
    icon: Snippet;
    title: string;
    detail: string | null;
    action: Snippet;
    alert: boolean;
  }

  interface Props {
    /** `Column` blocks. */
    children?: Snippet;
    /** Replaces the text shown when there are no entries. */
    empty?: Snippet;
  }

  let { children, empty }: Props = $props();

  const log = getAuditLogContext();
  const text = useText();
  const columns = new Registry<ColumnSpec>();

  setColumns(columns.add);

  // Fixed widths, so columns do not move as rows load or scroll by: each column gets its share of
  // the table. With a `width` on any column, the ones without one share what is left equally.
  const shares: Record<Field, number> = {
    occurredAt: 3,
    recordedAt: 3,
    actor: 1.7,
    action: 2,
    description: 4,
    target: 1.8,
    affectedUser: 1.7,
    outcome: 1.7,
    changes: 2.2,
    country: 1.3,
    requestId: 1.6,
  };

  function shareOf(column: ColumnSpec): number {
    return column.field === undefined ? 2 : shares[column.field];
  }

  const widths = $derived.by(() => {
    if (columns.items.some((column) => column.width !== undefined)) {
      return columns.items.map((column) => column.width ?? null);
    }

    const total = columns.items.reduce((sum, column) => sum + shareOf(column), 0);

    return columns.items.map((column) => `${(100 * shareOf(column)) / total}%`);
  });

  function headerOf(column: ColumnSpec): string {
    return column.header ?? (column.field === undefined ? '' : text.columns[column.field]);
  }
  const bars = ['w-28', 'w-20', 'w-3/4', 'w-14'];
  /** Placeholder rows while the first page loads, and the height of the empty and error panels. */
  const firstRows = 8;

  // Only the rows in view are rendered, and the next page loads near the end.
  const virtual = new AuditLogRows(log);
  /** The row that takes the Tab key: one row at a time, moved with the arrow keys. */
  let active = $state(0);
  let body = $state<HTMLElement | null>(null);

  const span = $derived(Math.max(columns.items.length, 1));
  const firstLoad = $derived(log.loading && !log.loadingMore && log.entries.length === 0);
  const failed = $derived(log.error !== null && log.entries.length === 0);
  const filtered = $derived(Object.keys(log.filter).length > 0);

  $effect(() => {
    if (active >= log.entries.length) active = Math.max(0, log.entries.length - 1);
  });

  /** Scrolls the row into view, and focuses it once it is rendered. */
  async function focusRow(index: number): Promise<void> {
    active = Math.min(Math.max(index, 0), log.entries.length - 1);
    virtual.scrollToIndex(active);

    for (let frame = 0; frame < 10; frame++) {
      await tick();

      const row = body?.querySelector<HTMLElement>(`[data-index="${active}"]`);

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

{#snippet placeholders(count: number)}
  {#each { length: count }, row (row)}
    <tr aria-hidden="true" class="h-10 border-b">
      {#each columns.items as column, index (column)}
        <td class="p-2"><Skeleton class="h-4 {bars[index % bars.length]}" /></td>
      {/each}
    </tr>
  {/each}
{/snippet}

{#snippet panel({ icon, title, detail, action, alert }: Panel)}
  <tr>
    <td colspan={span} class="h-80 p-6">
      <div class="mx-auto flex max-w-sm flex-col items-center gap-3 text-center" role={alert ? 'alert' : null}>
        <div class="bg-muted text-muted-foreground flex size-10 items-center justify-center rounded-full">
          {@render icon()}
        </div>
        <p class="font-medium">{title}</p>
        {#if detail}
          <p class="text-muted-foreground text-sm break-words">{detail}</p>
        {/if}
        {@render action()}
      </div>
    </td>
  </tr>
{/snippet}

<div role="status" class="sr-only">{firstLoad ? text.loading : ''}</div>

<div class="rounded-md border">
  <table
    data-slot="table"
    class="w-full table-fixed caption-bottom text-sm transition-opacity {log.loading && !log.loadingMore && log.entries.length > 0 ? 'opacity-60' : ''}"
    aria-label={text.table.label}
    aria-rowcount={log.entries.length + 1}
  >
    <colgroup>
      {#each columns.items as column, index (column)}
        <col style:width={widths[index]} />
      {/each}
    </colgroup>
    <Table.Header class="bg-background sticky top-0 z-10 shadow-[0_1px_0_var(--border)]">
      <Table.Row aria-rowindex={1} class="hover:bg-transparent">
        {#each columns.items as column (column)}
          <Table.Head scope="col" class="truncate text-start">{headerOf(column)}</Table.Head>
        {/each}
      </Table.Row>
    </Table.Header>
    <tbody bind:this={body} data-slot="table-body" class="[&_tr:last-child]:border-0" {@attach virtual.attach}>
      {#if firstLoad}
        {@render placeholders(firstRows)}
      {:else if failed}
        {#snippet failedIcon()}<CircleAlert class="text-destructive size-5" />{/snippet}
        {#snippet retry()}
          <Button variant="outline" size="sm" onclick={() => log.refresh()}>{text.table.retry}</Button>
        {/snippet}
        {@render panel({
          icon: failedIcon,
          title: text.table.failed,
          detail: log.error?.message ?? null,
          action: retry,
          alert: true,
        })}
      {:else if log.empty}
        {#snippet emptyIcon()}
          {#if filtered}<SearchX class="size-5" />{:else}<ScrollText class="size-5" />{/if}
        {/snippet}
        {#snippet clear()}
          {#if filtered}
            <Button variant="outline" size="sm" onclick={() => log.setFilter('')}>{text.empty.clear}</Button>
          {/if}
        {/snippet}
        {#if empty}
          <tr><td colspan={span} class="h-80 p-6 text-center">{@render empty()}</td></tr>
        {:else}
          {@render panel({
            icon: emptyIcon,
            title: filtered ? text.empty.noMatch : text.empty.none,
            detail: null,
            action: clear,
            alert: false,
          })}
        {/if}
      {:else}
        {#if virtual.before > 0}
          <tr aria-hidden="true" style:height="{virtual.before}px"></tr>
        {/if}
        {#each virtual.items as { key, index, entry } (key)}
          {#if entry}
            <Table.Row
              data-index={index}
              data-entry-id={entry.id}
              aria-rowindex={index + 2}
              aria-selected={log.selected?.id === entry.id}
              tabindex={index === active ? 0 : -1}
              class="aria-selected:bg-muted h-10 cursor-pointer"
              onclick={() => {
                active = index;
                log.select(entry);
              }}
              onkeydown={(event: KeyboardEvent) => onkeydown(event, index)}
              {@attach virtual.measure}
            >
              {#each columns.items as column (column)}
                <!-- One line per row, so every row is as tall as a placeholder: the detail shows all. -->
                <Table.Cell class="truncate">
                  {#if column.cell}
                    {@render column.cell(entry)}
                  {:else if column.field}
                    <Cell {entry} field={column.field} />
                  {/if}
                </Table.Cell>
              {/each}
            </Table.Row>
          {/if}
        {/each}
        {#if virtual.after > 0}
          <tr aria-hidden="true" style:height="{virtual.after}px"></tr>
        {/if}
        {#if log.loadingMore}
          {@render placeholders(3)}
        {:else if log.error}
          <tr>
            <td colspan={span} class="p-3">
              <div role="alert" class="flex flex-wrap items-center justify-center gap-3 text-sm">
                <CircleAlert class="text-destructive size-4" aria-hidden="true" />
                <span>{text.table.moreFailed}</span>
                <Button variant="outline" size="sm" onclick={() => log.loadMore()}>{text.table.retry}</Button>
              </div>
            </td>
          </tr>
        {/if}
      {/if}
    </tbody>
  </table>
</div>
