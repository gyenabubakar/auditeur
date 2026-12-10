<script lang="ts">
  import {
    filterErrorText,
    FilterInputState,
    filterTerms,
    getAuditLogContext,
    withoutTerm,
  } from '@auditeur/svelte';
  import type { FilterTerm } from '@auditeur/svelte';
  import { formatFilter } from 'auditeur/filter';
  import XIcon from '@lucide/svelte/icons/x';
  import { untrack } from 'svelte';
  import { Badge } from '#lib/components/ui/badge/index.js';
  import FilterField from '../audit-shared/filter-field.svelte';
  import { getAuditLogView } from './context.js';
  import { useText } from './text.js';

  const log = getAuditLogContext();
  const view = getAuditLogView();
  const text = useText();
  const input = new FilterInputState(untrack(() => log.filterText));
  const terms = $derived(filterTerms(log.filter));
  const shown = $derived(log.filterText === input.text ? log.filterError : null);
  const error = $derived(
    shown && filterErrorText(shown.problem, view.translation.filterErrors),
  );

  // A preset, a removed chip or the URL can change the filter too.
  $effect(() => {
    const applied = log.filterText;

    untrack(() => {
      if (applied !== input.text) input.setText(applied);
    });
  });

  function remove(term: FilterTerm): void {
    void log.setFilter(formatFilter(withoutTerm(log.filter, term)));
  }
</script>

<div class="flex min-w-72 flex-1 flex-col gap-1.5">
  <FilterField
    {input}
    {error}
    label={text.filter.label}
    placeholder={text.filter.placeholder}
    onapply={() => log.setFilter(input.text.trim())}
  />

  {#if terms.length > 0}
    <ul class="flex flex-wrap gap-1.5">
      {#each terms as term (`${term.key}-${term.index}`)}
        <li>
          <Badge variant="secondary" class="gap-1 pe-1 font-mono">
            <span dir="ltr">{term.text}</span>
            <button
              type="button"
              class="hover:bg-muted rounded-full p-0.5"
              aria-label={text.filter.remove(term.text)}
              onclick={() => remove(term)}
            >
              <XIcon class="size-3" />
            </button>
          </Badge>
        </li>
      {/each}
    </ul>
  {/if}
</div>
