import axe from 'axe-core';
import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { userEvent } from 'vitest/browser';
import AuditStreamsPage from '$lib/_test/audit-streams-page.svelte';
import { streamsSource } from '$lib/_test/streams-source.js';

import '$lib/../app.css';

async function openPage() {
  const screen = await render(AuditStreamsPage, { source: streamsSource() });

  await expect.element(screen.getByText('No streams yet.')).toBeInTheDocument();
  return screen;
}

async function createWebhook(screen: Awaited<ReturnType<typeof openPage>>, filter = '') {
  await screen.getByLabelText('URL').fill('https://hooks.example.test/audit');
  await screen.getByLabelText('Signing secret').fill('whsec_test_secret');

  if (filter !== '') {
    await screen.getByRole('combobox', { name: 'Only entries matching' }).fill(filter);
  }

  await screen.getByRole('button', { name: 'Create stream' }).click();
}

describe('the stream blocks', () => {
  it('create a stream with a filter, and never show its secret again', async () => {
    const screen = await openPage();

    await expect
      .element(screen.getByLabelText('Signing secret'))
      .toHaveAttribute('type', 'password');
    await createWebhook(screen, 'action:member.*');

    const table = screen.getByRole('table', { name: 'Log streams' });

    await expect.element(table.getByText('Webhook')).toBeInTheDocument();
    await expect.element(table.getByText('action:member.*')).toBeInTheDocument();
    await expect.element(screen.getByLabelText('Signing secret')).toHaveValue('');
    expect(document.body.innerHTML).not.toContain('whsec_test_secret');

    const results = await axe.run(document.body, { rules: { region: { enabled: false } } });

    expect(results.violations.map((violation) => violation.id)).toEqual([]);
  });

  it('show the fields of the destination chosen', async () => {
    const screen = await openPage();

    await screen.getByRole('combobox', { name: 'Destination' }).selectOptions('Amazon S3');
    await expect.element(screen.getByLabelText('Bucket')).toBeInTheDocument();
    await expect
      .element(screen.getByLabelText('Secret access key'))
      .toHaveAttribute('type', 'password');
    await expect.element(screen.getByLabelText('URL')).not.toBeInTheDocument();
  });

  it('refuse a filter that does not parse, and create nothing', async () => {
    const screen = await openPage();

    await createWebhook(screen, 'members');
    await expect.element(screen.getByText(/no free-text search/)).toBeInTheDocument();
    await expect.element(screen.getByText('No streams yet.')).toBeInTheDocument();
  });

  it('hide the filter error once the filter is edited', async () => {
    const screen = await openPage();
    const filter = screen.getByRole('combobox', { name: 'Only entries matching' });

    await createWebhook(screen, 'members');
    await expect.element(screen.getByText(/no free-text search/)).toBeInTheDocument();
    await filter.fill('members ');
    await expect.element(screen.getByText(/no free-text search/)).toBeInTheDocument();

    await filter.fill('action:member.*');
    await expect.element(screen.getByText(/no free-text search/)).not.toBeInTheDocument();
    await expect.element(filter).toHaveAttribute('aria-invalid', 'false');
  });

  it('create the stream when Enter is pressed in the filter', async () => {
    const screen = await openPage();

    await screen.getByLabelText('URL').fill('https://hooks.example.test/audit');
    await screen.getByLabelText('Signing secret').fill('whsec_test_secret');
    await screen.getByRole('combobox', { name: 'Only entries matching' }).fill('action:a.b');
    await userEvent.keyboard('{Escape}{Enter}');

    await expect
      .element(screen.getByRole('table', { name: 'Log streams' }).getByText('Webhook'))
      .toBeInTheDocument();
  });

  it('do not say every stream delivers while all of them are paused', async () => {
    const screen = await openPage();

    await createWebhook(screen);
    await expect.element(screen.getByText('Every stream is delivering.')).toBeInTheDocument();

    await screen.getByRole('button', { name: 'Pause' }).click();
    await expect
      .element(screen.getByText('Paused streams are not delivering.'))
      .toBeInTheDocument();
    await expect.element(screen.getByText('Every stream is delivering.')).not.toBeInTheDocument();
  });

  it('pause and resume a stream, and send a test that fails', async () => {
    const screen = await openPage();

    await createWebhook(screen);

    const table = screen.getByRole('table', { name: 'Log streams' });

    await table.getByRole('button', { name: 'Pause' }).click();
    await expect.element(table.getByText('Paused', { exact: true })).toBeInTheDocument();
    await table.getByRole('button', { name: 'Resume' }).click();
    await expect.element(table.getByText('Delivering', { exact: true })).toBeInTheDocument();

    await screen.getByRole('button', { name: 'Send a test' }).click();
    await expect.element(screen.getByRole('table').getByRole('status')).toHaveTextContent(/.+/);
    await expect.element(screen.getByText('Test delivered')).not.toBeInTheDocument();
  });

  it('have no axe violations in dark mode, with a stream and a failed test', async () => {
    document.documentElement.classList.add('dark');

    try {
      const screen = await openPage();

      await createWebhook(screen);
      await screen.getByRole('button', { name: 'Send a test' }).click();
      await expect.element(screen.getByRole('table').getByRole('status')).toHaveTextContent(/.+/);

      const results = await axe.run(document.body, { rules: { region: { enabled: false } } });

      expect(
        results.violations.map((violation) => ({
          id: violation.id,
          nodes: violation.nodes.map((node) => node.html.slice(0, 120)),
        })),
      ).toEqual([]);
    } finally {
      document.documentElement.classList.remove('dark');
    }
  });

  it('remove a stream only after a second press', async () => {
    const screen = await openPage();

    await createWebhook(screen);
    const table = screen.getByRole('table', { name: 'Log streams' });

    await table.getByRole('button', { name: 'Remove', exact: true }).click();
    await expect.element(table.getByText('Webhook')).toBeInTheDocument();
    await table.getByRole('button', { name: 'Remove for good' }).click();
    await expect.element(screen.getByText('No streams yet.')).toBeInTheDocument();
  });
});
