import { flushSync, mount, unmount } from 'svelte';
import { afterEach, expect, it, vi } from 'vitest';
import type { AuditSource } from 'auditeur';
import OwnTable from './_test/own-table.svelte';
import { entry } from './_test/source.ts';
import { AuditLogState } from './audit-log.svelte.ts';

let app: Record<string, unknown> | null = null;

afterEach(async () => {
  if (app) await unmount(app);
  app = null;
  window.scrollTo(0, 0);
});

/** 500 entries, 50 a page, by a numeric cursor. Their ids start with `prefix`. */
function pagedSource(): AuditSource & { calls: number; prefix: string } {
  const source = {
    calls: 0,
    prefix: 'e',
    query: async ({ cursor }: { cursor?: string | null }) => {
      source.calls += 1;

      const from = Number(cursor ?? 0);
      const entries = Array.from({ length: 50 }, (_, index) =>
        entry(`${source.prefix}${from + index}`),
      );

      return { entries, nextCursor: from + 50 < 500 ? String(from + 50) : null };
    },
  };

  return source;
}

async function render() {
  const source = pagedSource();
  const log = new AuditLogState({ source });

  app = mount(OwnTable, { target: document.body, props: { log } });
  await log.refresh();
  flushSync();
  await vi.waitFor(() =>
    expect(document.querySelectorAll('tbody tr[data-index]').length).toBeGreaterThan(0),
  );

  return { source, log };
}

it('renders only the rows in view in a table of your own', async () => {
  await render();

  expect(document.querySelectorAll('tbody tr[data-index]').length).toBeLessThan(50);
});

it('loads the next page as the reader scrolls near the end', async () => {
  const { source, log } = await render();

  window.scrollTo(0, document.documentElement.scrollHeight);
  await vi.waitFor(() => expect(source.calls).toBe(2));
  await vi.waitFor(() => expect(log.entries.length).toBe(100));
});

it('shows the new entries when a new first page has as many rows as the last', async () => {
  const { source, log } = await render();

  source.prefix = 'new';
  await log.refresh();
  flushSync();

  await vi.waitFor(() => {
    expect(document.querySelector('tbody tr[data-index="0"]')?.textContent).toBe('new0');
  });
});
