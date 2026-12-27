/**
 * Makes the pictures of the audit log UI page (src/assets/docs/ui/) from the real blocks, in light and dark.
 *
 * Run it from the repo root while the site's dev server runs, and give the address if it is not Astro's default:
 *   node website/scripts/ui-screenshots.ts http://localhost:4321
 */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

// Playwright belongs to the blocks' package, whose tests use it, and sharp to Astro.
const blocks = createRequire(
  new URL('../../shadcn-registries/svelte/package.json', import.meta.url),
);
const astro = createRequire(createRequire(import.meta.url).resolve('astro/package.json'));
const { chromium } = blocks('playwright');
const sharp = astro('sharp');

const site = process.argv[2] ?? 'http://localhost:4321';
const out = fileURLToPath(new URL('../src/assets/docs/ui/', import.meta.url));
const demoFolder = fileURLToPath(new URL('../node_modules/.ui-screenshots/', import.meta.url));
// Vite does not watch node_modules, so a new name per run keeps it from serving the last run's file.
const demoFile = `demo-${Date.now()}.svelte`;

/** Acme's log in a real Auditeur (the memory adapter), read through the blocks. Vite compiles it like any component. */
const DEMO = `
<script module lang="ts">
  import { toDTOPage } from 'auditeur';
  import { ApiKeyCreated, ApiKeyRevoked, ApiKeyUsedDenied } from 'auditeur/events/api-keys';
  import { AuthLoginFailed, AuthMfaEnabled } from 'auditeur/events/auth';
  import { DataExported } from 'auditeur/events/data';
  import { MemberInvited, MemberRemoved, MemberRoleUpdated } from 'auditeur/events/members';
  import { createTestAudit } from 'auditeur/testing';

  const TENANT = 'tenant_acme';
  const ADA = { id: 'usr_ada', email: 'ada@acme.dev', name: 'Ada Moreau' };
  const LIN = { id: 'usr_lin', email: 'lin@acme.dev', name: 'Lin Park' };
  const SAM = { id: 'usr_sam', email: 'sam@acme.dev', name: 'Sam Okafor' };
  const KOFI = { id: 'usr_kofi', email: 'kofi@acme.dev', name: 'Kofi Mensah' };

  const user = (person) => ({ type: 'user', user: person });
  const ci = { type: 'api_key', key: { id: 'key_ci', name: 'ci-deploy', prefix: 'ak_ci' }, issuedBy: ADA };
  const agent = { type: 'agent', name: 'assistant', onBehalfOf: LIN };
  const on = (person) => ({ target: { id: person.id, name: person.name }, affectedUser: person });
  const role = (before, after) => ({ changes: { before: { role: before }, after: { role: after } } });

  const ENTRIES = [
    ['2026-12-01T08:12:40Z', user(ADA), 'log', 'MemberInvited', { target: { id: 'inv_1' }, affectedUser: KOFI, metadata: { email: 'kofi@acme.dev', role: 'viewer' } }],
    ['2026-12-02T09:31:05Z', user(KOFI), 'log', 'AuthMfaEnabled', { affectedUser: KOFI, metadata: { method: 'totp' } }],
    ['2026-12-03T13:20:47Z', user(ADA), 'log', 'ApiKeyCreated', { target: { id: 'key_ci', name: 'ci-deploy' }, changes: { before: null, after: { name: 'ci-deploy', scopes: ['deploy:write'], expiresAt: null } } }],
    ['2026-12-04T10:02:18Z', user(ADA), 'log', 'MemberRoleUpdated', { ...on(LIN), ...role('viewer', 'editor') }],
    ['2026-12-07T15:44:09Z', user(LIN), 'log', 'DataExported', { metadata: { resource: 'invoices', format: 'csv', count: 214 } }],
    ['2026-12-08T07:58:33Z', { type: 'anonymous' }, 'deny', 'AuthLoginFailed', { affectedUser: SAM, metadata: { identifier: 'sam@acme.dev', reason: 'invalid_credentials' }, reason: 'wrong password' }],
    ['2026-12-09T11:27:56Z', agent, 'deny', 'DataExported', { metadata: { resource: 'members', format: 'csv' }, reason: 'agents may not export members' }],
    ['2026-12-10T10:14:03Z', user(SAM), 'deny', 'MemberRoleUpdated', { ...on(LIN), ...role('editor', 'admin'), reason: 'only admins change roles' }],
    ['2026-12-10T14:51:12Z', ci, 'log', 'ApiKeyRevoked', { target: { id: 'key_old', name: 'old-deploy' } }],
    ['2026-12-10T16:05:51Z', user(ADA), 'log', 'MemberRemoved', { ...on(KOFI), metadata: { reason: 'left the company' } }],
    ['2026-12-10T16:42:07Z', user(ADA), 'log', 'MemberRoleUpdated', { ...on(LIN), ...role('editor', 'admin') }],
  ];

  const QUESTIONS = [
    { question: 'Every change to members', filter: 'action:member.*' },
    { question: 'Everything refused this month', filter: 'outcome:denied created:2026-12' },
    { question: 'Everything Ada did', filter: 'actor:ada@acme.dev' },
    { question: 'What API keys did', filter: 'actor_type:api_key' },
    { question: 'What AI agents did', filter: 'actor_type:agent' },
    { question: 'Every export of data', filter: 'action:data.exported' },
  ];

  async function acme() {
    let now = new Date();
    const audit = createTestAudit({
      clock: () => now,
      events: {
        ApiKeyCreated, ApiKeyRevoked, ApiKeyUsedDenied, AuthLoginFailed, AuthMfaEnabled,
        DataExported, MemberInvited, MemberRemoved, MemberRoleUpdated,
      },
    });

    for (const [index, [at, actor, kind, event, input]] of ENTRIES.entries()) {
      now = new Date(at);
      const writer = audit.bind({
        tenantId: TENANT,
        actor,
        requestId: 'req_' + (7301 + index * 13),
        origin: { country: 'GH', ip: '203.0.113.9' },
      });
      // A denial and an export belong to no transaction. For the rest, the memory database takes any object as one.
      const tx = kind === 'deny' || event === 'DataExported' ? {} : { tx: {} };
      await writer[kind][event]({ ...tx, ...input });
      now = new Date(now.getTime() + 2000);
      await audit.database.seal(TENANT, { limit: 10 });
    }

    return {
      query: async (input) => toDTOPage(await audit.query({ tenantId: TENANT, ...input })),
      export: (input) => audit.exportStream({ tenantId: TENANT, ...input }),
      presets: async () => QUESTIONS,
    };
  }

  const stream = {
    tenantId: TENANT, pii: 'mask', cursor: 120, failures: 0, lastError: null, nextAttemptAt: null,
    createdAt: '2026-11-02T09:00:00Z', status: 'active',
  };
  const STREAMS = [
    { ...stream, streamId: 'stream_1', destinationType: 'datadog', filter: 'action:member.*', status: 'failing', failures: 4, lastError: 'Datadog answered 403: the API key is not valid.', lastDeliveredAt: '2026-12-10T14:51:14Z', nextAttemptAt: '2026-12-10T17:00:00Z' },
    { ...stream, streamId: 'stream_2', destinationType: 'webhook', filter: null, lastDeliveredAt: '2026-12-10T16:42:09Z' },
    { ...stream, streamId: 'stream_3', destinationType: 's3', filter: 'outcome:denied', status: 'paused', lastDeliveredAt: '2026-12-09T11:27:58Z' },
  ];
  const streams = { list: async () => STREAMS };
</script>

<script lang="ts">
  import { ar } from '@auditeur/svelte/translations';
  import * as AuditLog from '$registry/audit-log/index.js';
  import * as AuditStreams from '$registry/audit-streams/index.js';

  let { screen } = $props();
</script>

<main style="padding: 28px; font-size: 14px">
  {#if screen === 'streams'}
    <h1 style="font-size: 22px; font-weight: 600; margin-bottom: 16px">Log streams</h1>
    <AuditStreams.Root source={streams} locale="en-US">
      <AuditStreams.Status />
      <AuditStreams.List />
      <AuditStreams.Create>
        <AuditStreams.Destination type="webhook" />
        <AuditStreams.Destination type="datadog" />
        <AuditStreams.Destination type="splunk" />
        <AuditStreams.Destination type="s3" />
        <AuditStreams.Destination type="otlp" />
        <AuditStreams.Filter />
      </AuditStreams.Create>
    </AuditStreams.Root>
  {:else}
    <h1 dir={screen === 'arabic' ? 'rtl' : 'ltr'} style="font-size: 22px; font-weight: 600; margin-bottom: 16px">
      {screen === 'arabic' ? 'سجل التدقيق' : 'Audit log'}
    </h1>
    {#await acme() then source}
      <AuditLog.Root
        {source}
        locale={screen === 'arabic' ? 'ar' : 'en-US'}
        {...screen === 'arabic' ? { translation: ar } : {}}
      >
        <AuditLog.Toolbar>
          <AuditLog.Filter />
          <AuditLog.Presets />
          <AuditLog.Export format="csv" />
        </AuditLog.Toolbar>
        <AuditLog.Table>
          {#if screen !== 'phone'}
            <AuditLog.Column field="occurredAt" width="12.5rem" />
            <AuditLog.Column field="actor" width="11rem" />
          {/if}
          <AuditLog.Column field="description" />
          <AuditLog.Column field="outcome" width="5.5rem" />
        </AuditLog.Table>
        <AuditLog.Detail />
        <AuditLog.Pagination />
      </AuditLog.Root>
    {/await}
  {/if}
</main>
`;

interface Shot {
  file: string;
  screen: 'log' | 'streams' | 'phone' | 'arabic';
  width: number;
  /** The window's height. Defaults to the height of the content. */
  height?: number;
  /** The one element to take. Defaults to the whole window. */
  only?: string;
  // oxlint-disable-next-line typescript/no-explicit-any -- Playwright is loaded without its types
  act?: (page: any) => Promise<void>;
}

/** What the browser needs to show the demo component. */
interface DemoInput {
  props: object;
  dark: boolean;
  url: string;
}

const shots: Shot[] = [
  {
    file: 'audit-log-ui-filter',
    screen: 'log',
    width: 960,
    act: async (page) => {
      await page.getByRole('combobox').fill('action:member.* actor_type:user');
      await page.getByRole('combobox').press('Enter');
      await page.getByText('5 entries').waitFor();
      await page.evaluate(() => (document.activeElement as HTMLElement).blur());
    },
  },
  {
    file: 'audit-log-ui-before-and-after',
    screen: 'log',
    width: 960,
    height: 550,
    only: '[role=dialog]',
    act: async (page) => {
      await page.getByText('changed the role of Lin Park to admin').first().click();
      await page.getByRole('dialog').waitFor();
      // The page behind the sheet would show along its edge.
      await page.addStyleTag({ content: 'main { visibility: hidden }' });
    },
  },
  {
    file: 'audit-log-ui-saved-questions',
    screen: 'log',
    width: 960,
    act: async (page) => {
      await page.getByRole('button', { name: 'Questions' }).click();
      await page.getByText('Every change to members').waitFor();
    },
  },
  { file: 'audit-log-ui-streams', screen: 'streams', width: 960 },
  { file: 'audit-log-ui-phone', screen: 'phone', width: 390 },
  { file: 'audit-log-ui-arabic-right-to-left', screen: 'arabic', width: 960 },
];

mkdirSync(out, { recursive: true });
mkdirSync(demoFolder, { recursive: true });
writeFileSync(demoFolder + demoFile, DEMO);

const browser = await chromium.launch();

try {
  for (const { file, screen, width, height, only, act } of shots) {
    for (const theme of ['light', 'dark']) {
      const page = await browser.newPage({
        viewport: { width, height: 800 },
        deviceScaleFactor: 2,
        locale: 'en-US',
        timezoneId: 'UTC',
        reducedMotion: 'reduce',
      });

      page.setDefaultTimeout(10_000);
      page.on('pageerror', (error: Error) => console.error(file, error));

      // Any page gives the site's styles; its content makes room for the demo.
      await page.goto(`${site}/404/`, { waitUntil: 'networkidle' });
      await page.evaluate(
        async (demo: DemoInput) => {
          const { mount } = await import('/@id/svelte' as string);
          const { default: Demo } = await import(demo.url);

          document.documentElement.classList.toggle('dark', demo.dark);
          document.documentElement.style.scrollbarGutter = 'auto';
          document.body.replaceChildren();
          mount(Demo, { target: document.body, props: demo.props });
        },
        {
          props: { screen },
          dark: theme === 'dark',
          url: `/node_modules/.ui-screenshots/${demoFile}`,
        },
      );
      await page.locator('main table tbody tr:not([aria-hidden])').first().waitFor();
      await act?.(page);

      const content = await page.evaluate(() => document.querySelector('main')!.offsetHeight);

      await page.setViewportSize({ width, height: height ?? content });
      await page.mouse.move(0, 0);
      await page.waitForTimeout(500);

      const png = await (only ? page.locator(only) : page).screenshot();

      // 256 colours are enough for a flat page, and make the file less than half as big.
      await sharp(png).png({ palette: true, effort: 10 }).toFile(`${out}${file}-${theme}.png`);
      await page.close();
      console.log(`${file}-${theme}.png`);
    }
  }
} finally {
  await browser.close();
  rmSync(demoFolder, { recursive: true, force: true });
}
