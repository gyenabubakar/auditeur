import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

// A test password for the seeded members, made for these tests.
const PASSWORD = 'example-test-pass-1';

/** Signs in, or signs up the first time: only the seeded members can. */
async function signIn(page: Page, email: string): Promise<void> {
  await page.context().clearCookies();

  for (const action of ['Sign in', 'Sign up']) {
    await page.goto('/login');
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Password').fill(PASSWORD);
    await page.getByRole('button', { name: action, exact: true }).click();
    await page.waitForLoadState('networkidle');

    if (new URL(page.url()).pathname === '/') return;
  }

  throw new Error(`Could not sign in as ${email}`);
}

async function changeRole(page: Page, member: string, role: string): Promise<void> {
  await page.goto('/');
  await page.getByLabel('Member', { exact: true }).selectOption({ label: member });
  await page.getByLabel('New role').selectOption(role);
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('status')).toBeVisible();
}

test('a role change and a refused one are in the log, read through the remote function', async ({
  page,
}) => {
  await signIn(page, 'alan@example.com');
  await changeRole(page, 'Grace Hopper', 'admin');

  await signIn(page, 'ada@example.com');
  await changeRole(page, 'Alan Turing', 'editor');
  await changeRole(page, 'Alan Turing', 'viewer');

  await page.goto('/audit');
  const log = page.getByRole('table', { name: 'Audit log' });

  await page.getByRole('button', { name: 'Questions' }).click();
  await page.getByRole('button', { name: /^Every refused role change/ }).click();
  await expect(page).toHaveURL(/filter=action%3Amember\.role_change_denied/);
  await expect(log.getByText('Alan Turing was refused a role change').first()).toBeVisible();

  await page.getByRole('button', { name: 'Questions' }).click();
  await page.getByRole('button', { name: /^Every role change/ }).click();
  await expect(log.getByText('changed the role of Alan Turing to viewer').first()).toBeVisible();
});

test('the export comes from the +server.ts endpoint, as a CSV file', async ({ page }) => {
  await signIn(page, 'ada@example.com');
  await page.goto('/audit');
  await expect(
    page.getByRole('table', { name: 'Audit log' }).getByRole('row').nth(1),
  ).toBeVisible();

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Export CSV' }).click(),
  ]);
  const csv = await readFile((await download.path())!, 'utf8');

  expect(download.suggestedFilename()).toMatch(/^audit-log-.*\.csv$/);
  expect(csv).toContain('auth.login_succeeded');
});

test('an editor reads the log with personal data hidden, and a viewer cannot read it', async ({
  page,
}) => {
  await signIn(page, 'grace@example.com');
  await page.goto('/audit');
  await expect(
    page.getByRole('table', { name: 'Audit log' }).getByText('hidden').first(),
  ).toBeVisible();

  const exported = await page.request.post('/audit/export', { data: { format: 'csv' } });

  expect(exported.status()).toBe(200);

  await signIn(page, 'alan@example.com');
  await page.goto('/audit');
  await expect(page.getByText('Only admins and editors read the audit log')).toBeVisible();

  const response = await page.request.post('/audit/export', { data: { format: 'csv' } });

  expect(response.status()).toBe(403);
});

test('only an admin manages log streams', async ({ page }) => {
  await signIn(page, 'alan@example.com');
  await page.goto('/audit/streams');
  await expect(page.getByText('Only admins manage log streams')).toBeVisible();

  await signIn(page, 'ada@example.com');
  await page.goto('/audit/streams');
  // The form's fields are bound once the page has hydrated.
  await page.waitForLoadState('networkidle');
  await page.getByPlaceholder('https://').fill('https://hooks.example.test/audit');
  await page.getByLabel('Signing secret').fill('whsec_e2e_test');
  await page.getByRole('button', { name: 'Create stream' }).click();

  const stream = page.getByRole('row', { name: /Webhook/ });

  await expect(stream).toBeVisible();
  await stream.getByRole('button', { name: 'Pause' }).click();
  await expect(stream.getByText('Paused')).toBeVisible();
  await stream.getByRole('button', { name: 'Remove' }).click();
  await stream.getByRole('button', { name: 'Remove for good' }).click();

  await expect(stream).toHaveCount(0);
});
