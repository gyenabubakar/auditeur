import { untrack } from 'svelte';
import { goto } from '$app/navigation';
import { page } from '$app/state';
import { getAuditLogContext } from './context.js';
import type { AuditLogState } from './audit-log.svelte.js';

/**
 * Keeps the log's filter in the URL's query string, so a question can be shared as a link,
 * and back and forward move between filters. Call it while a component under the root block
 * initializes. Without a state, it takes the root's from context.
 */
export function syncFilterWithUrl(
  state: AuditLogState = getAuditLogContext(),
  param = 'filter',
): void {
  $effect(() => {
    const text = page.url.searchParams.get(param) ?? '';

    untrack(() => {
      if (text !== state.filterText) void state.setFilter(text);
    });
  });

  $effect(() => {
    if (state.filterError !== null) return;

    const text = state.filterText;
    const url = new URL(untrack(() => page.url.href));

    if (text === '') url.searchParams.delete(param);
    else url.searchParams.set(param, text);

    if (url.search === untrack(() => page.url.search)) return;

    // reset: false keeps the focus in the filter input and the scroll position.
    void goto(url, { reset: false });
  });
}
