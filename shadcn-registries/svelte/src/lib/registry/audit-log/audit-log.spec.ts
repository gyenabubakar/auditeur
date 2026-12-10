import { de, en } from '@auditeur/svelte/translations';
import { FIXTURE_QUESTIONS, FIXTURE_SIZE } from 'auditeur/testing';
import axe from 'axe-core';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { userEvent } from 'vitest/browser';
import type { AuditEntryDTO, AuditSource } from 'auditeur';
import AuditLogPage from '$lib/_test/audit-log-page.svelte';
import { fixtureSource } from '$lib/_test/fixture-source.js';

import '$lib/../app.css';

async function openPage(source?: AuditSource) {
  const screen = await render(AuditLogPage, { source: source ?? (await fixtureSource()) });

  await expect.element(screen.getByText(`${FIXTURE_SIZE} entries`)).toBeInTheDocument();
  return screen;
}

/** `region` is left out: a test renders a block, not a whole page with landmarks. */
async function noAxeViolations(): Promise<void> {
  const results = await axe.run(document.body, { rules: { region: { enabled: false } } });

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

    expect(times).toHaveLength(FIXTURE_SIZE);
    expect(times).toEqual([...times].sort().reverse());
    await expect.element(screen.getByRole('button', { name: 'Questions' })).toBeInTheDocument();
    await noAxeViolations();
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
    await noAxeViolations();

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
    const [sample] = (await (await fixtureSource()).query({ filter: {}, limit: 1 })).entries;
    const entries = Array.from({ length: 10_000 }, (_, index): AuditEntryDTO => ({
      ...sample!,
      id: `entry_${index}`,
    }));
    const started = performance.now();
    const screen = await render(AuditLogPage, {
      source: { query: async () => ({ entries, nextCursor: null }) },
    });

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
});

function escape(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
