import { afterEach, describe, expect, it, vi } from 'vitest';
import { FIXTURE_EVENTS, FIXTURE_TENANT, writeFixture } from '~/adapter-tests/fixture.ts';
import { createInstance } from '~/auditeur.ts';
import * as agents from '~/catalog/agents.ts';
import * as apiKeys from '~/catalog/api-keys.ts';
import * as auth from '~/catalog/auth.ts';
import * as data from '~/catalog/data.ts';
import * as impersonation from '~/catalog/impersonation.ts';
import * as incident from '~/catalog/incident.ts';
import * as members from '~/catalog/members.ts';
import * as roles from '~/catalog/roles.ts';
import * as teams from '~/catalog/teams.ts';
import * as users from '~/catalog/users.ts';
import * as workspace from '~/catalog/workspace.ts';
import { defaultAlerts } from '~/delivery/alerts.ts';
import { AuditConfigError, AuditPermissionError, AuditValidationError } from '~/errors.ts';
import { defineEvent } from '~/events/index.ts';
import { LIFECYCLE_EVENTS } from '~/lifecycle/events.ts';
import { memoryAdapter } from '~/memory/adapter.ts';
import { writerOf } from '~/named-methods.ts';
import { gdpr } from '~/packs/gdpr.ts';
import { hipaa } from '~/packs/hipaa.ts';
import { iso27001 } from '~/packs/iso27001.ts';
import { soc2 } from '~/packs/soc2.ts';
import { ANY_METADATA } from '~/query/internal-events.ts';
import { TEST_KEK } from '~/testing/index.ts';
import type { AuditeurOptions } from '~/auditeur-types.ts';
import type { EventHandle } from '~/events/types.ts';
import { CATALOG_ACTIONS } from './catalog-actions.ts';
import { definePack } from './check.ts';
import type { CompliancePack } from './types.ts';

const PACKS = [soc2, iso27001, hipaa, gdpr];
const CATALOG_MODULES = [
  agents,
  apiKeys,
  auth,
  data,
  impersonation,
  incident,
  members,
  roles,
  teams,
  users,
  workspace,
];
const ALERTS = defaultAlerts({ destination: { type: 'x', send: async () => undefined } });
const CONTEXT = { tenantId: FIXTURE_TENANT, actor: { type: 'system' as const, name: 'auditor' } };

/** An event for every action the packs name that the fixture does not define. */
function eventsFor(packs: readonly CompliancePack[]): Record<string, EventHandle> {
  const defined = new Set<string>(Object.values(FIXTURE_EVENTS).map((event) => event.action));
  const actions = new Set(
    packs.flatMap((pack) => pack.controls.flatMap((control) => control.events)),
  );

  const missing = [...actions]
    .filter((action) => !defined.has(action) && !action.startsWith('audit_log.'))
    .filter((action) => action !== 'data.erased' && action !== 'data.redacted');

  return Object.fromEntries(
    missing.map((action) => [
      action,
      defineEvent(action, { standalone: true }) as unknown as EventHandle,
    ]),
  );
}

const STUBS = eventsFor(PACKS);

type Extra = Partial<Omit<AuditeurOptions<unknown>, 'events'>>;

function instance(extra: Extra = {}) {
  return createInstance(
    {
      database: memoryAdapter(),
      events: { ...FIXTURE_EVENTS, ...STUBS },
      keys: { kek: TEST_KEK },
      alerts: ALERTS,
      packs: PACKS,
      ...extra,
    },
    true,
  );
}

async function withFixture(extra: Extra = {}) {
  const audit = instance(extra);

  await writeFixture(audit);
  await audit.seal();

  return audit;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('the soc2 pack on the fixture', () => {
  // Counted by hand from the fixture rows, for 2026 and for March 2026.
  const YEAR: Record<string, number[]> = {
    'CC6.1': [3, 0],
    'CC6.2': [0, 0, 3, 0],
    'CC6.3': [0, 3, 1],
    'CC6.4': [],
    'CC6.5': [],
    'CC6.6': [0, 0, 5],
    'CC6.7': [2, 1],
    'CC7.1': [3],
    'CC7.2': [3, 1],
    'CC7.3': [0],
    'CC7.4': [0, 2],
  };

  const MARCH: Record<string, number[]> = {
    'CC6.2': [0, 0, 1, 0],
    'CC6.3': [0, 0, 0],
    'CC6.6': [0, 0, 3],
    'CC6.7': [2, 0],
    'CC7.1': [1],
    'CC7.2': [3, 1],
  };

  it('answers every question of every control with the counts the fixture holds', async () => {
    const audit = await withFixture();

    for (const [period, expected] of [
      ['2026', YEAR],
      ['2026-03', MARCH],
    ] as const) {
      for (const [control, counts] of Object.entries(expected)) {
        const evidence = await audit.context.run(CONTEXT, () =>
          audit.evidence({ pack: 'soc2', control, period }),
        );

        expect([control, period, evidence.results.map((result) => result.count)]).toEqual([
          control,
          period,
          counts,
        ]);
      }
    }
  });

  it('gives the newest entries, the limits, and logs that evidence was made', async () => {
    const audit = await withFixture();
    const evidence = await audit.context.run(CONTEXT, () =>
      audit.evidence({ pack: 'soc2', control: 'CC6.3', period: '2026', sample: 2 }),
    );
    const changes = evidence.results[1];

    expect(changes!.entries.map((entry) => entry.occurredAt)).toEqual([
      '2026-02-02T09:00:00.000Z',
      '2026-01-20T09:00:00.000Z',
    ]);
    expect(changes!.filter).toContain('created:');
    expect(evidence.control.limits.length).toBeGreaterThan(0);
    expect(evidence.period).toEqual({
      text: '2026',
      from: '2026-01-01T00:00:00.000Z',
      to: '2027-01-01T00:00:00.000Z',
    });

    const logged = await audit.context.run(CONTEXT, () =>
      audit.query({ filter: 'action:audit_log.evidence_generated' }),
    );

    expect(logged.entries[0]!.metadata).toMatchObject({
      pack: 'soc2',
      control: 'CC6.3',
      period: '2026',
      counts: [0, 3, 1],
    });
  });

  it('says when the period starts before logging did', async () => {
    const audit = await withFixture();
    const before = await audit.context.run(CONTEXT, () =>
      audit.evidence({ pack: 'soc2', control: 'CC6.3', period: '2026-03' }),
    );
    const later = await audit.context.run(CONTEXT, () =>
      audit.evidence({ pack: 'soc2', control: 'CC6.3', period: '2999' }),
    );

    expect(before.startsBeforeLogging).toBe(true);
    expect(later.startsBeforeLogging).toBe(false);
  });

  it('passes through authorize, and refuses an unknown pack, control or period', async () => {
    const audit = await withFixture({
      authorize: (request) => ({ allow: request.operation !== 'evidence' }),
    });

    function ask(pack: string, control: string, period: string) {
      return audit.context.run(CONTEXT, () => audit.evidence({ pack, control, period }));
    }

    await expect(ask('soc2', 'CC6.3', '2026')).rejects.toThrow(AuditPermissionError);
    await expect(ask('pci', 'CC6.3', '2026')).rejects.toThrow(AuditValidationError);
    await expect(ask('soc2', 'CC9.9', '2026')).rejects.toThrow(/no control CC9.9/);

    const open = await withFixture();

    await expect(
      open.context.run(CONTEXT, () =>
        open.evidence({ pack: 'soc2', control: 'CC6.3', period: '>=2026-01-01' }),
      ),
    ).rejects.toThrow(/one closed range/);
  });

  it('exports a folder: a README, one CSV per question, and a bundle', async () => {
    const audit = await withFixture();
    const files = new Map<string, string>();

    for await (const file of audit.context.run(CONTEXT, () =>
      audit.evidenceExport({
        tenantId: FIXTURE_TENANT,
        pack: 'soc2',
        control: 'CC6.3',
        period: '2026',
      }),
    )) {
      let text = '';

      for await (const chunk of file.content) text += chunk;

      files.set(file.path, text);
    }

    expect([...files.keys()]).toEqual([
      'README.md',
      '01-every-change-to-what-an-ai-agent-may-do-its-scopes-and-its-t.csv',
      '02-every-privilege-change-in-the-period.csv',
      '03-privilege-changes-that-were-refused.csv',
      'bundle.ndjson',
    ]);
    expect(files.get('README.md')).toContain('Every privilege change in the period: **3** entries');
    expect(files.get('README.md')).toContain('not legal advice');
    // 3 comment lines, the header, then one line per entry.
    expect(
      files.get('02-every-privilege-change-in-the-period.csv')!.trim().split('\n'),
    ).toHaveLength(7);
    expect(files.get('bundle.ndjson')).toContain('"auditeur.bundle"');
  });
});

describe('the evidence bundle', () => {
  it('holds the sealed entries of the period only, with no signing to extend it', async () => {
    const audit = await withFixture();
    let bundle = '';

    for await (const file of audit.evidenceExport({
      tenantId: FIXTURE_TENANT,
      pack: 'soc2',
      control: 'CC6.3',
      period: '2026-02',
    })) {
      for await (const chunk of file.content) if (file.path === 'bundle.ndjson') bundle += chunk;
    }

    const lines = bundle
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as { type: string });

    // 2 February, 10 February, 14 February and 28 February.
    expect(lines.filter((line) => line.type === 'link')).toHaveLength(4);
  });
});

describe('pack checks at startup', () => {
  it('lists events no registered event writes, with the catalog module that has them', () => {
    expect(() =>
      createInstance(
        {
          database: memoryAdapter(),
          events: FIXTURE_EVENTS,
          keys: { kek: TEST_KEK },
          packs: [soc2],
        },
        true,
      ),
    ).toThrow(/auth\.login_succeeded.*auditeur\/events\/auth/s);
  });

  it('requires the incident events in the incident controls of every built-in pack', () => {
    const ids = new Set(['CC7.3', 'CC7.4', '164.308(a)(1)(ii)(D)', '164.308(a)(6)(ii)', 'A.5.26']);
    const controls = PACKS.flatMap((pack) => pack.controls).filter((c) => ids.has(c.id));

    expect(controls).toHaveLength(ids.size);

    for (const control of controls) {
      expect(control.events.some((action) => action.startsWith('incident.'))).toBe(true);
      expect(control.optional?.some((action) => action.startsWith('incident.'))).not.toBe(true);
    }
  });

  it('reports a control that has no registered event at all', () => {
    const Other = defineEvent('probe.other', { standalone: true });
    const pack = definePack({
      id: 'probe',
      name: 'Probe',
      version: '1.0.0',
      source: { title: 'Ours', note: 'Ours.' },
      controls: [
        {
          id: 'P.1',
          title: 'Pings',
          asks: 'Pings are logged.',
          events: [],
          optional: ['agent.connected'],
          evidence: [],
          limits: [],
        },
      ],
    });
    function make(events: Record<string, EventHandle>) {
      return () =>
        createInstance(
          { database: memoryAdapter(), events, keys: { kek: TEST_KEK }, packs: [pack] },
          true,
        );
    }

    expect(make({ Other: Other as unknown as EventHandle })).toThrow(
      /P\.1.*has no registered event/s,
    );
    expect(make({ AgentConnected: agents.AgentConnected as unknown as EventHandle })).not.toThrow();
  });

  it('starts with every built-in pack when the whole catalog is registered', () => {
    const events = Object.fromEntries(
      [
        agents,
        apiKeys,
        auth,
        data,
        impersonation,
        incident,
        members,
        roles,
        teams,
        users,
        workspace,
      ].flatMap((module) => Object.entries(module) as unknown as [string, EventHandle][]),
    );

    expect(() =>
      createInstance(
        {
          database: memoryAdapter(),
          events,
          keys: { kek: TEST_KEK },
          alerts: ALERTS,
          packs: PACKS,
        },
        true,
      ),
    ).not.toThrow();
  });

  it('starts with every built-in pack when only the events they require are registered', () => {
    const required = new Set(PACKS.flatMap((pack) => pack.controls.flatMap((c) => c.events)));
    const events = Object.fromEntries(
      CATALOG_MODULES.flatMap(
        (module) => Object.entries(module) as unknown as [string, EventHandle][],
      ).filter(([, event]) => required.has(event.action)),
    );

    expect(Object.values(events).some((event) => event.action.startsWith('agent.'))).toBe(false);
    expect(Object.keys(events).length).toBeGreaterThan(0);
    expect(() =>
      createInstance(
        {
          database: memoryAdapter(),
          events,
          keys: { kek: TEST_KEK },
          alerts: ALERTS,
          packs: PACKS,
        },
        true,
      ),
    ).not.toThrow();
  });

  it('fails on a typo in an optional name, and accepts a catalog or registered one', () => {
    function pack(optional: string[]) {
      return definePack({
        id: 'mine',
        name: 'Mine',
        version: '1.0.0',
        source: { title: 'Ours', note: 'Ours.' },
        controls: [
          {
            id: 'X.1',
            title: 'x',
            asks: 'x',
            events: ['member.removed'],
            optional,
            evidence: [{ question: 'Agents', filter: 'action:agent.connected' }],
            limits: [],
          },
        ],
      });
    }

    function make(optional: string[]) {
      return createInstance(
        {
          database: memoryAdapter(),
          events: FIXTURE_EVENTS,
          keys: { kek: TEST_KEK },
          packs: [pack(optional)],
        },
        true,
      );
    }

    expect(() => make(['agent.connected'])).not.toThrow();
    expect(() => make(['agent.conected'])).toThrow(
      /optional agent\.conected, which is neither registered nor in the catalog/,
    );
  });

  it('lists in CATALOG_ACTIONS every action the catalog defines', () => {
    const lifecycle = new Set<string>(
      [...LIFECYCLE_EVENTS].map((event) => (event as EventHandle).action),
    );
    const actions = CATALOG_MODULES.flatMap((module) =>
      (Object.values(module) as unknown as EventHandle[]).map((event) => event.action),
    ).filter((action) => !lifecycle.has(action));

    expect([...CATALOG_ACTIONS].sort()).toEqual([...actions].sort());
  });

  it('refuses a bad filter, a created: filter, a missing alert and repeated ids', () => {
    const bad = definePack({
      id: 'mine',
      name: 'Mine',
      version: '1.0.0',
      source: { title: 'Ours', note: 'Ours.' },
      alerts: ['nope'],
      controls: [
        {
          id: 'X.1',
          title: 'x',
          asks: 'x',
          events: [],
          evidence: [
            { question: 'Bad key', filter: 'colour:red' },
            { question: 'Has a period', filter: 'created:2026' },
            { question: 'Unlisted', filter: 'action:probe.other' },
          ],
          limits: [],
        },
        { id: 'X.1', title: 'again', asks: 'x', events: [], evidence: [], limits: [] },
      ],
    });

    function make() {
      return createInstance(
        { database: memoryAdapter(), events: {}, keys: { kek: TEST_KEK }, packs: [bad, bad] },
        true,
      );
    }

    expect(make).toThrow(AuditConfigError);
    expect(make).toThrow(/Bad key/);
    expect(make).toThrow(/must not use created:/);
    expect(make).toThrow(/alert rule nope/);
    expect(make).toThrow(/Two controls have the id X.1/);

    expect(make).toThrow(/Two packs have the id mine/);
    expect(make).toThrow(/asks about probe\.other, which the control's events do not list/);
  });

  it('warns when a tier keeps a pack event shorter than the pack asks', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    instance({ retention: { tiers: { short: '90d', long: '7y' }, default: 'short' } });

    expect(warn.mock.calls.map((call) => String(call[0])).join('\n')).toMatch(
      /soc2: member\.role_updated is kept 90d \(tier short\), but the pack asks for at least 1y/,
    );
  });
});

describe('coverage', () => {
  const Pinged = defineEvent('probe.pinged', { standalone: true });
  const Noted = defineEvent('probe.noted', { standalone: true });
  const pack = definePack({
    id: 'probe',
    name: 'Probe',
    version: '1.0.0',
    source: { title: 'Ours', note: 'Ours.' },
    controls: [
      {
        id: 'P.1',
        title: 'Pings',
        asks: 'Pings are logged.',
        events: ['probe.pinged'],
        evidence: [{ question: 'Every ping', filter: 'action:probe.pinged' }],
        limits: [],
      },
    ],
  });

  function probe() {
    return createInstance(
      {
        database: memoryAdapter(),
        events: { Pinged, Noted },
        keys: { kek: TEST_KEK },
        packs: [pack],
      },
      true,
    );
  }

  it('fails when an event a pack needs was never written, and passes once it is', async () => {
    const audit = probe();
    const before = await audit.coverage();

    expect(before.ok).toBe(false);
    expect(before.findings).toContainEqual({
      level: 'error',
      check: 'not_written',
      message:
        'probe.pinged is defined but has no entries in 90 days (probe P.1 expects it). Is a call site missing? If it is rare, list it in rare.',
    });

    await audit.context.run(CONTEXT, () => audit.log.Pinged({}));

    const after = await audit.coverage();

    expect(after.ok).toBe(true);
    expect(after.findings).toContainEqual(
      expect.objectContaining({
        level: 'warning',
        check: 'not_written',
        message: expect.stringContaining('probe.noted'),
      }),
    );
  });

  it('reports fields that look personal but have no privacy marker', async () => {
    const Contacted = defineEvent('probe.contacted', {
      standalone: true,
      metadata: ANY_METADATA,
    });
    const audit = createInstance(
      { database: memoryAdapter(), events: { Contacted }, keys: { kek: TEST_KEK } },
      true,
    );

    await audit.context.run(CONTEXT, () =>
      audit.log.Contacted({ metadata: { contact: 'ada@example.com' } } as never),
    );

    const report = await audit.coverage({ tenantId: FIXTURE_TENANT });

    expect(report.findings).toContainEqual({
      level: 'warning',
      check: 'unmarked',
      message: 'probe.contacted: metadata.contact looks like an email, with no privacy marker',
    });
  });

  it('passes every built-in pack on a setup that writes all their events', async () => {
    const audit = await withFixture();

    for (const event of Object.values(STUBS)) {
      await audit.context.run(CONTEXT, () => writerOf(audit).log(event as never, {} as never));
    }

    const report = await audit.coverage();
    const errors = report.findings.filter((finding) => finding.level === 'error');

    expect(errors).toEqual([]);
    expect(report.ok).toBe(true);
  });

  it('makes a registered optional event that was never written a warning', async () => {
    const Optional = defineEvent('probe.optional', { standalone: true });
    const optionalPack = definePack({
      ...pack,
      controls: [
        {
          ...pack.controls[0]!,
          events: ['probe.noted'],
          optional: ['probe.optional'],
          evidence: [],
        },
      ],
    });
    const audit = createInstance(
      {
        database: memoryAdapter(),
        events: { Noted, Optional },
        keys: { kek: TEST_KEK },
        packs: [optionalPack],
      },
      true,
    );

    await audit.context.run(CONTEXT, () => audit.log.Noted({}));

    const report = await audit.coverage();

    expect(report.ok).toBe(true);
    expect(report.findings).toContainEqual(
      expect.objectContaining({
        level: 'warning',
        check: 'not_written',
        message: expect.stringContaining('probe.optional'),
      }),
    );
  });

  it('makes a rare event a warning', async () => {
    const report = await probe().coverage({ rare: ['probe.pinged'] });

    expect(report.ok).toBe(true);
    expect(report.findings).toContainEqual(
      expect.objectContaining({
        level: 'warning',
        message: expect.stringContaining('probe.pinged'),
      }),
    );
  });
});
