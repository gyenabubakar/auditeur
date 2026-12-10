import { flushSync } from 'svelte';
import { beforeEach, expect, it } from 'vitest';
import { AuditLogState } from './audit-log.svelte.ts';
import { syncFilterWithUrl } from './sync-filter.svelte.ts';
import { navigations } from './testing-app-navigation.ts';
import { page } from './testing-app-state.svelte.ts';
import { manualSource } from './testing-source.ts';

beforeEach(() => {
  navigations.length = 0;
});

function synced(url: string) {
  page.url = new URL(url);

  const source = manualSource();
  const state = new AuditLogState({ source });
  const stop = $effect.root(() => syncFilterWithUrl(state));

  flushSync();

  return { source, state, stop };
}

it('reads the filter from the URL, and writes a new filter to it', () => {
  const { source, state, stop } = synced('https://app.test/audit?filter=outcome%3Adenied&tab=2');

  expect(state.filterText).toBe('outcome:denied');
  expect(source.pending[0]?.call.filter).toEqual({ outcome: ['denied'] });
  expect(navigations).toEqual([]);

  void state.setFilter('actor_type:api_key');
  flushSync();

  expect(navigations).toEqual(['https://app.test/audit?filter=actor_type%3Aapi_key&tab=2']);

  void state.setFilter('');
  flushSync();

  expect(navigations[1]).toBe('https://app.test/audit?tab=2');
  stop();
});

it('follows the URL back, and leaves it alone while the text does not parse', () => {
  const { state, stop } = synced('https://app.test/audit');

  void state.setFilter('nonsense');
  flushSync();
  expect(navigations).toEqual([]);

  page.url = new URL('https://app.test/audit?filter=outcome%3Aallowed');
  flushSync();

  expect(state.filterText).toBe('outcome:allowed');
  expect(state.filterError).toBeNull();
  stop();
});
