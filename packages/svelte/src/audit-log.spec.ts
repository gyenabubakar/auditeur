import { describe, expect, it } from 'vitest';
import type { AuditSource } from 'auditeur';
import { entry, manualSource } from './_test/source.ts';
import { AuditLogState } from './audit-log.svelte.ts';

function page(ids: string[], nextCursor: string | null = null) {
  return { entries: ids.map(entry), nextCursor };
}

describe('AuditLogState', () => {
  it('queries the parsed filter with the limit and locale', async () => {
    const source = manualSource();
    const state = new AuditLogState({ source, locale: 'fr', limit: 2 });
    const loading = state.setFilter('outcome:denied');

    expect(state.loading).toBe(true);
    expect(source.pending[0]?.call).toEqual({
      filter: { outcome: ['denied'] },
      cursor: null,
      limit: 2,
      locale: 'fr',
    });

    source.pending[0]?.resolve(page(['a', 'b'], 'next'));
    await loading;

    expect(state.entries.map((e) => e.id)).toEqual(['a', 'b']);
    expect(state).toMatchObject({ loading: false, loaded: true, hasMore: true, empty: false });
  });

  it('keeps the applied filter and does not query when the text does not parse', async () => {
    const source = manualSource();
    const state = new AuditLogState({ source, filter: 'outcome:denied' });

    await state.setFilter('hello');

    expect(source.pending).toHaveLength(0);
    expect(state.filterText).toBe('hello');
    expect(state.filterError?.problem).toEqual({ code: 'notAFilter', token: 'hello' });
    expect(state.filter).toEqual({ outcome: ['denied'] });
  });

  it('drops a response that arrives after a newer request started', async () => {
    const source = manualSource();
    const state = new AuditLogState({ source });
    const first = state.setFilter('outcome:denied');
    const second = state.setFilter('outcome:allowed');

    source.pending[1]?.resolve(page(['new']));
    await second;
    source.pending[0]?.resolve(page(['old']));
    await first;

    expect(state.entries.map((e) => e.id)).toEqual(['new']);
    expect(state.loading).toBe(false);
  });

  it('appends the next page with its cursor, and stops at the last page', async () => {
    const source = manualSource();
    const state = new AuditLogState({ source });
    const first = state.refresh();

    source.pending[0]?.resolve(page(['a'], 'c1'));
    await first;

    const more = state.loadMore();

    expect(state.loadingMore).toBe(true);
    expect(source.pending[1]?.call.cursor).toBe('c1');
    source.pending[1]?.resolve(page(['b']));
    await more;
    expect(state.loadingMore).toBe(false);

    await state.loadMore();

    expect(state.entries.map((e) => e.id)).toEqual(['a', 'b']);
    expect(source.pending).toHaveLength(2);
  });

  it('keeps an error, and is not empty while it has one', async () => {
    const source = manualSource();
    const state = new AuditLogState({ source });
    const loading = state.refresh();

    source.pending[0]?.reject(new Error('forbidden'));
    await loading;

    expect(state.error?.message).toBe('forbidden');
    expect(state).toMatchObject({ loading: false, loaded: true, empty: false });
  });

  it('drops the rows when a new first page fails, and keeps them when the next one fails', async () => {
    const source = manualSource();
    const state = new AuditLogState({ source });
    const first = state.refresh();

    source.pending[0]?.resolve(page(['a'], 'c1'));
    await first;

    const more = state.loadMore();

    source.pending[1]?.reject(new Error('timeout'));
    await more;
    expect(state.entries.map((e) => e.id)).toEqual(['a']);
    expect(state).toMatchObject({ hasMore: true, loadingMore: false });

    const again = state.refresh();

    source.pending[2]?.reject(new Error('forbidden'));
    await again;
    expect(state.entries).toEqual([]);
    expect(state.hasMore).toBe(false);
  });

  it('unselects an entry the new page does not have', async () => {
    const source = manualSource();
    const state = new AuditLogState({ source });

    state.select(entry('a'));

    const loading = state.refresh();

    source.pending[0]?.resolve(page(['b']));
    await loading;

    expect(state.selected).toBeNull();
  });

  it('exports the applied filter as a Blob, from a stream too', async () => {
    const calls: unknown[] = [];
    const source: AuditSource = {
      query: async () => page([]),
      export: async (input) => {
        calls.push(input);
        return new Blob(['a,b\n']).stream();
      },
    };

    const state = new AuditLogState({ source, filter: 'outcome:denied' });
    const file = await state.export('csv');

    expect(await file.text()).toBe('a,b\n');
    expect(calls).toEqual([{ filter: { outcome: ['denied'] }, format: 'csv' }]);
    expect(state.exporting).toBe(false);
    await expect(new AuditLogState({ source: manualSource() }).export('csv')).rejects.toThrow(
      /no export/,
    );
  });

  it('loads presets once, and none without presets on the source', async () => {
    let calls = 0;
    const presets = [{ question: 'Refused', filter: 'outcome:denied' }];
    const state = new AuditLogState({
      source: {
        query: async () => page([]),
        presets: async () => {
          calls++;
          return presets;
        },
      },
    });

    await state.loadPresets();
    await state.loadPresets();

    expect(state.presets).toEqual(presets);
    expect(calls).toBe(1);
  });

  it('loads the presets again in a new locale', async () => {
    const asked: (string | undefined)[] = [];
    const state = new AuditLogState({
      source: {
        query: async () => page([]),
        presets: async ({ locale }) => {
          asked.push(locale);
          return [{ question: `In ${locale ?? 'en'}`, filter: 'outcome:denied' }];
        },
      },
    });

    await state.loadPresets();
    await state.setLocale('de');

    expect(asked).toEqual([undefined, 'de']);
    expect(state.presets[0]?.question).toBe('In de');
  });

  it('loads the presets again after a load fails', async () => {
    let fail = true;
    const state = new AuditLogState({
      source: {
        query: async () => page([]),
        presets: async () => {
          if (fail) throw new Error('offline');

          return [{ question: 'Refused', filter: 'outcome:denied' }];
        },
      },
    });

    await expect(state.loadPresets()).rejects.toThrow('offline');
    fail = false;
    await state.loadPresets();

    expect(state.presets).toHaveLength(1);
  });
});
