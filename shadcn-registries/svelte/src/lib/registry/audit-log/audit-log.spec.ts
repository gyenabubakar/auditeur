import { ar, de, en } from '@auditeur/svelte/translations';
import { FIXTURE_QUESTIONS, FIXTURE_SIZE } from 'auditeur/testing';
import axe from 'axe-core';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { page, userEvent } from 'vitest/browser';
import type { AuditSource } from 'auditeur';
import AllColumnsPage from '$lib/_test/all-columns-page.svelte';
import AuditLogPage from '$lib/_test/audit-log-page.svelte';
import CustomSnippetsPage from '$lib/_test/custom-snippets-page.svelte';
import { fixtureSource, longSource, pagedSource, stateSources } from '$lib/_test/fixture-source.js';
import WrappedPage from '$lib/_test/wrapped-page.svelte';

import '$lib/../app.css';

async function openPage(source?: AuditSource) {
  const screen = await render(AuditLogPage, { source: source ?? (await fixtureSource()) });

  await expect.element(screen.getByText(`${FIXTURE_SIZE} entries`)).toBeInTheDocument();
  return screen;
}

/** `region` is left out: a test renders a block, not a whole page with landmarks. */
async function noAxeViolations(context: Element = document.body): Promise<void> {
  // Mid fade-in, text is see-through and fails color contrast.
  await Promise.all(document.getAnimations().map((animation) => animation.finished));

  const results = await axe.run(context, { rules: { region: { enabled: false } } });

  expect(
    results.violations.map((violation) => ({
      id: violation.id,
      nodes: violation.nodes.map((node) => node.html.slice(0, 120)),
    })),
  ).toEqual([]);
}

describe('the audit log blocks', () => {
  it('show the fixture, newest first, with no axe violations', async () => {
    const screen = await openPage();
    const times = [...document.querySelectorAll('[data-entry-id] time')].map((time) =>
      time.getAttribute('datetime'),
    );

    // Only the rows in the window are rendered.
    expect(times.length).toBeGreaterThan(4);
    expect(times).toEqual([...times].sort().reverse());
    await expect.element(screen.getByText(`${FIXTURE_SIZE} entries`)).toBeInTheDocument();
    await expect.element(screen.getByRole('button', { name: 'Questions' })).toBeInTheDocument();
    await noAxeViolations();
  });

  it('show placeholder rows under the header while the first page loads', async () => {
    const screen = await render(AuditLogPage, { source: stateSources.loading });

    await expect.element(screen.getByRole('columnheader', { name: 'When' })).toBeInTheDocument();
    await expect
      .element(screen.getByRole('status').first())
      .toHaveTextContent('Loading the audit log');
    expect(document.querySelectorAll('tbody [data-slot="skeleton"]').length).toBeGreaterThan(0);
  });

  it('show a failed first page in the table, and load it again', async () => {
    const source = await pagedSource(5);

    source.failing = true;

    const screen = await render(AuditLogPage, { source });
    const alert = screen.getByRole('alert');

    await expect.element(alert).toHaveTextContent('The audit log could not load');
    await expect.element(alert).toHaveTextContent('The connection timed out.');
    source.failing = false;
    await alert.getByRole('button', { name: 'Try again' }).click();
    await expect.element(screen.getByText('5 entries')).toBeInTheDocument();
  });

  it('clear a filter that matches nothing', async () => {
    const screen = await openPage();

    await screen.getByRole('combobox', { name: 'Filter' }).fill('actor:nobody@example.com');
    await userEvent.keyboard('{Enter}');
    await expect.element(screen.getByText('No entries match this filter.')).toBeInTheDocument();
    await screen.getByRole('button', { name: 'Clear the filter' }).click();
    await expect.element(screen.getByText(/^\d+ entries$/)).toBeInTheDocument();
  });

  it('load the next page near the end, and keep the rows when it fails', async () => {
    const source = await pagedSource(120);
    const screen = await render(AuditLogPage, { source });

    await expect.element(screen.getByText('50 entries')).toBeInTheDocument();
    window.scrollTo(0, document.documentElement.scrollHeight);
    await expect.element(screen.getByText('100 entries')).toBeInTheDocument();

    source.failing = true;
    window.scrollTo(0, document.documentElement.scrollHeight);
    await expect
      .element(screen.getByRole('alert'))
      .toHaveTextContent('More entries could not load.');
    await expect.element(screen.getByText('100 entries')).toBeInTheDocument();

    source.failing = false;
    await screen.getByRole('alert').getByRole('button', { name: 'Try again' }).click();
    await expect.element(screen.getByText('120 entries')).toBeInTheDocument();
  });

  it('show the texts of the translation given', async () => {
    const screen = await render(AuditLogPage, {
      source: await fixtureSource(),
      translation: de,
      locale: 'de',
    });

    await expect.element(screen.getByText(`${FIXTURE_SIZE} Einträge`)).toBeInTheDocument();
    await expect.element(screen.getByRole('button', { name: 'Fragen' })).toBeInTheDocument();
    await expect
      .element(screen.getByRole('columnheader', { name: 'Was geschah' }))
      .toBeInTheDocument();
    await expect
      .element(screen.getByRole('button', { name: 'Als CSV exportieren' }))
      .toBeInTheDocument();
    await expect
      .element(screen.getByText(/hat die Rolle von .+ geändert/).first())
      .toBeInTheDocument();

    await screen.getByRole('button', { name: 'Fragen' }).click();

    await expect
      .element(
        screen
          .getByRole('list', { name: de.log.presets.list })
          .getByText(FIXTURE_QUESTIONS[0]!.translations!.de!),
      )
      .toBeInTheDocument();
    await userEvent.keyboard('{Escape}');

    const input = screen.getByRole('combobox', { name: de.log.filter.label });

    await input.fill('country:ghana');
    await userEvent.keyboard('{Enter}');
    await expect
      .element(screen.getByText(de.filterErrors.badValue.country('ghana')))
      .toBeInTheDocument();
  });

  it('lay out right to left in Arabic, and keep names and code in order', async () => {
    const screen = await render(AllColumnsPage, {
      source: await fixtureSource(),
      translation: ar,
      locale: 'ar',
    });

    await expect.element(screen.getByRole('row').nth(1)).toBeInTheDocument();
    expect(screen.container.querySelector('section')?.dir).toBe('rtl');

    const header = screen.getByRole('columnheader').first().element();
    const row = screen.getByRole('row').nth(1).element();

    // The first column is on the right.
    expect(header.getBoundingClientRect().right).toBeCloseTo(row.getBoundingClientRect().right, 0);

    const arrow = screen.container.querySelector('[aria-hidden="true"].rtl\\:-scale-x-100');

    expect(getComputedStyle(arrow!).scale).toBe('-1 1');
    expect(screen.container.querySelector('bdi')?.textContent).toBeTruthy();
    expect(screen.container.querySelector('[data-testid="entry-id"]')).not.toBeNull();
    await noAxeViolations();

    await screen.getByRole('row').filter({ hasText: ar.log.outcome.denied }).first().click();

    const dialog = screen.getByRole('dialog');

    await expect.element(dialog).toHaveAttribute('dir', 'rtl');
    await expect
      .element(dialog.getByRole('button', { name: ar.log.detail.close }))
      .toBeInTheDocument();
    await expect
      .element(dialog.getByText(/^[a-z_]+\.[a-z_.]+$/).first())
      .toHaveAttribute('dir', 'ltr');
    // After the slide in: it opens from the left.
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(dialog.element().getBoundingClientRect().left).toBe(0);
    await noAxeViolations(dialog.element());
  });

  it('keep the filter and its suggestions left to right in Arabic', async () => {
    const { innerWidth, innerHeight } = window;

    // Wide enough for the list to be narrower than the input, so its side shows.
    await page.viewport(1280, 800);

    try {
      const screen = await render(AuditLogPage, {
        source: await fixtureSource(),
        translation: ar,
        locale: 'ar',
      });
      const input = screen.getByRole('combobox');

      await input.fill('act');

      const list = screen.getByRole('listbox');

      await expect.element(list.getByRole('option').first()).toBeInTheDocument();
      // In right to left, `actor:` would show as `:actor`.
      expect(getComputedStyle(list.getByRole('option').first().element()).direction).toBe('ltr');
      expect(list.element().getBoundingClientRect().left).toBe(
        input.element().getBoundingClientRect().left,
      );
    } finally {
      await page.viewport(innerWidth, innerHeight);
    }
  });

  it('list the questions given as Preset children before the source ones', async () => {
    const screen = await openPage();

    await screen.getByRole('button', { name: 'Questions' }).click();

    const questions = screen.getByRole('list', { name: 'Saved questions' }).getByRole('button');

    await expect.element(questions.first()).toHaveTextContent(/^Everything API keys did/);
    expect(questions.elements()).toHaveLength(FIXTURE_QUESTIONS.length + 1);
  });

  it('answer every fixture question from the presets block', async () => {
    const screen = await openPage();

    for (const { question, count } of FIXTURE_QUESTIONS) {
      await screen.getByRole('button', { name: 'Questions' }).click();
      await screen.getByRole('button', { name: new RegExp(`^${escape(question)}`) }).click();

      const text = count === 0 ? 'No entries match this filter.' : en.log.pagination.loaded(count);

      await expect.element(screen.getByText(text), { timeout: 3000 }).toBeInTheDocument();
    }
  });

  it('apply a typed filter, show it as a chip, and remove it', async () => {
    const screen = await openPage();
    const input = screen.getByRole('combobox', { name: 'Filter' });

    await input.fill('denied');
    await userEvent.keyboard('{Enter}');
    await expect.element(screen.getByText(/no free-text search/)).toBeInTheDocument();
    await expect.element(input).toHaveAttribute('aria-invalid', 'true');

    await input.fill('outcome:denied');
    await userEvent.keyboard('{Enter}');
    await expect.element(screen.getByText('5 entries')).toBeInTheDocument();

    // Every read is logged as audit_log.viewed, so the unfiltered log has grown past the fixture.
    await screen.getByRole('button', { name: 'Remove outcome:denied' }).click();
    await expect.element(input).toHaveValue('');
    await expect
      .element(screen.getByText(/^\d+ entries$/))
      .toHaveTextContent(new RegExp(`^${FIXTURE_SIZE + 2} entries$`));
    await expect.element(screen.getByRole('button', { name: /^Remove / })).not.toBeInTheDocument();
  });

  it('suggest keys and values, picked with the keyboard', async () => {
    const screen = await openPage();
    const input = screen.getByRole('combobox', { name: 'Filter' });

    await input.fill('outc');
    await expect.element(screen.getByRole('option', { name: 'outcome:' })).toBeInTheDocument();
    await userEvent.keyboard('{ArrowDown}{Enter}');
    await expect.element(input).toHaveValue('outcome:');
    await userEvent.keyboard('{ArrowDown}{ArrowDown}{Enter}');

    await expect.element(input).toHaveValue('outcome:denied ');
    await userEvent.keyboard('{Enter}');
    await expect.element(screen.getByText('5 entries')).toBeInTheDocument();
  });

  it('open an entry from the keyboard, and filter by its request', async () => {
    const screen = await openPage();
    const firstRow = screen.getByRole('row').nth(1);

    (firstRow.element() as HTMLElement).focus();
    await userEvent.keyboard('{ArrowDown}{Enter}');

    const sheet = screen.getByRole('dialog');

    await expect.element(sheet).toBeInTheDocument();
    // The page behind the overlay fades out, so only the sheet is checked.
    await noAxeViolations(sheet.element());

    await sheet.getByRole('button', { name: /Show everything in this request/ }).click();
    await expect.element(sheet).not.toBeInTheDocument();
    await expect.element(screen.getByText(/^request_id:/)).toBeInTheDocument();
  });

  it('close the entry with Escape and give the focus back to its row', async () => {
    const screen = await openPage();
    const row = screen.getByRole('row').nth(2);

    await row.click();
    await expect.element(screen.getByRole('dialog')).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    await expect.element(screen.getByRole('dialog')).not.toBeInTheDocument();
    expect(document.activeElement).toBe(row.element());
  });

  it('show a change as before and after', async () => {
    const screen = await openPage();

    await screen.getByRole('combobox', { name: 'Filter' }).fill('changed:seats');
    await userEvent.keyboard('{Enter}');
    await expect.element(screen.getByText('2 entries')).toBeInTheDocument();
    await screen.getByRole('row').nth(1).click();

    const diff = screen.getByRole('dialog').getByRole('table');

    await expect.element(diff.getByRole('rowheader', { name: 'seats' })).toBeInTheDocument();
  });

  it('export the applied filter as a file', async () => {
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    const screen = await openPage();

    await screen.getByRole('button', { name: 'Export CSV' }).click();
    await vi.waitFor(() => expect(click).toHaveBeenCalled());

    const link = click.mock.contexts[0] as HTMLAnchorElement;

    expect(link.download).toMatch(/^audit-log-\d{4}-\d{2}-\d{2}\.csv$/);
    expect(await (await fetch(link.href)).text()).toMatch(/^id,occurred_at/m);
    await vi.waitFor(() => expect(revoke).toHaveBeenCalledWith(link.href));
    click.mockRestore();
    revoke.mockRestore();
  });

  it('render only the rows in view, so 10,000 loaded rows stay fast', async () => {
    const source = await longSource(10_000);
    const started = performance.now();
    const screen = await render(AuditLogPage, { source });

    await expect.element(screen.getByText('10000 entries')).toBeInTheDocument();
    expect(performance.now() - started).toBeLessThan(2000);
    expect(document.querySelectorAll('[data-entry-id]').length).toBeLessThan(60);

    const last = screen.getByRole('row').nth(1);

    (last.element() as HTMLElement).focus();
    await userEvent.keyboard('{End}');
    await vi.waitFor(() => {
      expect(document.activeElement?.getAttribute('data-index')).toBe('9999');
    });
    expect(document.querySelectorAll('[data-entry-id]').length).toBeLessThan(60);
  });

  it('follow the page, not a parent that clips overflow but never scrolls', async () => {
    const source = await pagedSource(2000);
    const query = vi.spyOn(source, 'query');
    // Common in app layouts: makes overflow-y compute to auto, yet the div never scrolls.
    const screen = await render(WrappedPage, { source, class: 'overflow-x-hidden' });

    await expect.element(screen.getByRole('row').nth(1)).toBeInTheDocument();
    await new Promise((resolve) => setTimeout(resolve, 1000));
    expect(query).toHaveBeenCalledTimes(1);
    expect(document.querySelectorAll('[data-entry-id]').length).toBeLessThan(60);
  });

  it('follow a parent box that scrolls, and load more at its end', async () => {
    const source = await pagedSource(2000);
    const query = vi.spyOn(source, 'query');
    const screen = await render(WrappedPage, { source, class: 'h-96 overflow-y-auto' });
    const box = screen.getByTestId('wrapper').element();

    await expect.element(screen.getByRole('row').nth(1)).toBeInTheDocument();
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(query).toHaveBeenCalledTimes(1);
    expect(document.querySelectorAll('[data-entry-id]').length).toBeLessThan(40);

    box.scrollTop = box.scrollHeight;
    await vi.waitFor(() => expect(query).toHaveBeenCalledTimes(2));
  });

  it('keep the row moved to with the keyboard below the sticky header', async () => {
    const screen = await render(AuditLogPage, { source: await longSource(300) });

    await expect.element(screen.getByText('300 entries')).toBeInTheDocument();
    window.scrollTo(0, 3000);
    await vi.waitFor(() => {
      expect(document.querySelector('[data-index="80"]')).not.toBeNull();
    });
    document.querySelector<HTMLElement>('[data-index="80"]')!.focus();

    for (let step = 0; step < 30; step += 1) {
      await userEvent.keyboard('{ArrowUp}');

      const row = document.activeElement!.getBoundingClientRect();
      const header = document.querySelector('thead')!.getBoundingClientRect();

      expect(row.top).toBeGreaterThanOrEqual(header.bottom - 1);
    }
  });

  it('have no axe violations in dark mode: rows, an entry, empty and failed', async () => {
    document.documentElement.classList.add('dark');

    try {
      const screen = await render(AllColumnsPage, { source: await fixtureSource() });

      await expect.element(screen.getByRole('row').nth(1)).toBeInTheDocument();
      await noAxeViolations();

      await screen.getByRole('row').filter({ hasText: 'Denied' }).first().click();
      await expect.element(screen.getByRole('dialog')).toBeInTheDocument();
      // After the sheet's slide in: half-faded text fails contrast.
      await new Promise((resolve) => setTimeout(resolve, 600));
      await noAxeViolations(screen.getByRole('dialog').element());
      screen.unmount();

      for (const source of [stateSources.empty, stateSources.failing]) {
        const state = await render(AuditLogPage, { source });

        await expect.element(state.getByRole('button').last()).toBeInTheDocument();
        await new Promise((resolve) => setTimeout(resolve, 300));
        await noAxeViolations();
        state.unmount();
      }
    } finally {
      document.documentElement.classList.remove('dark');
    }
  });

  it('show every built-in field, a renamed header and a column of your own', async () => {
    const screen = await render(AllColumnsPage, { source: await fixtureSource() });
    const headers = screen.getByRole('columnheader');

    await expect.element(screen.getByRole('row').nth(1)).toBeInTheDocument();
    expect(headers.elements().map((header) => header.textContent?.trim())).toEqual([
      'When',
      'Recorded',
      'By',
      'Action',
      'What happened',
      'Outcome',
      'On',
      'Affected user',
      'Changes',
      'Country',
      'Request',
      'Entry',
    ]);
    expect(screen.getByTestId('entry-id').elements().length).toBeGreaterThan(0);

    const changed = screen.getByRole('row').filter({ hasText: /seats\s*10 →\s*12/ });

    await expect.element(changed).toHaveTextContent('United States');
    await expect.element(changed).toHaveTextContent('Workspace settings changed');
  });

  it('title the entry with its label, and its action beside it', async () => {
    const screen = await openPage();

    await screen.getByRole('row').nth(1).click();

    const title = screen.getByRole('dialog').getByRole('heading').first();

    await expect.element(title).toHaveTextContent(/[A-Z][a-z].*[a-z_]+\.[a-z_]+/);
  });

  it('show hidden metadata values by their label', async () => {
    const [entry] = (await (await fixtureSource()).query({ filter: {}, limit: 1 })).entries;
    const source: AuditSource = {
      query: async () => ({
        entries: [{ ...entry!, metadata: { token: { $redacted: 'sensitive' }, plan: 'pro' } }],
        nextCursor: null,
      }),
    };

    const screen = await render(AuditLogPage, { source });

    await screen.getByRole('row').nth(1).click();

    const metadata = screen.getByRole('dialog').getByText(/"plan"/);

    await expect.element(metadata).toHaveTextContent('"token": "[hidden]"');
  });

  it('show an erased target and person as Hidden, without calling the custom snippets', async () => {
    const [entry] = (await (await fixtureSource()).query({ filter: {}, limit: 1 })).entries;
    const erased = { $redacted: 'erased' } as const;
    const source: AuditSource = {
      query: async () => ({
        entries: [
          {
            ...entry!,
            target: { type: 'doc', id: 'doc_1', name: erased },
            affectedUser: { id: 'user_1', name: erased, email: erased },
            changes: { fields: ['plan'], before: { plan: 'pro' }, after: { plan: null } },
          },
        ],
        nextCursor: null,
      }),
    };

    const screen = await render(CustomSnippetsPage, { source });
    const row = screen.getByRole('row').nth(1);

    await expect.element(row).toHaveTextContent('doc');
    await expect.element(row).toHaveTextContent('→ null');
    expect(row.getByText(en.log.hidden.erased, { exact: true }).elements()).toHaveLength(2);
    expect(document.body.textContent).not.toContain('[object Object]');
    expect(document.body.textContent).not.toContain('custom target');

    expect(document.body.textContent).not.toContain('custom user');
  });

  it('load presets once without an unhandled error when the source fails', async () => {
    const source: AuditSource = {
      ...(await fixtureSource()),
      presets: async () => {
        throw new Error('presets are down');
      },
    };

    await openPage(source);
  });
});

function escape(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
