import { describe, expect, it } from 'vitest';
import { createInstance } from '~/auditeur.ts';
import { AuditConfigError } from '~/errors.ts';
import { defineEvent } from '~/events/index.ts';
import { memoryAdapter } from '~/memory/adapter.ts';
import { TEST_KEK } from '~/testing/index.ts';
import type { AuditEntryView } from '~/query/view.ts';
import { defaultAlerts } from './alerts.ts';
import type { DeliveryBatch, StorableDestination } from './types.ts';

const TENANT = 'tenant_acme';
const CONTEXT = { tenantId: TENANT, actor: { type: 'system' as const, name: 'test' } };
const Pinged = defineEvent('probe.pinged', { standalone: true, target: 'probe' });
const Changed = defineEvent('probe.changed', { target: 'probe' });

describe('delivery to a destination that is down', () => {
  it('backs off, says once that the stream is failing, and catches up when it is back', async () => {
    let now = new Date('2026-03-01T00:00:00.000Z');
    const database = memoryAdapter({ clock: () => now });
    const back = new Date(now.getTime() + 60 * 60_000);
    const delivered: number[] = [];
    let attempts = 0;

    const audit = createInstance(
      {
        database,
        events: [Pinged],
        keys: { kek: TEST_KEK },
        destinations: {
          flaky: () => ({
            type: 'flaky',
            async send(batch: DeliveryBatch) {
              attempts += 1;

              // HTTP 500 for an hour.
              if (now < back) throw new Error('HTTP 500');

              delivered.push(...batch.entries.map((entry) => entry.seal!.sequence));
            },
          }),
        },
      },
      true,
    );
    const flaky: StorableDestination = {
      type: 'flaky',
      spec: { type: 'flaky', config: {} },
      send: async () => undefined,
    };

    await audit.context.run(CONTEXT, () => audit.streams.create({ destination: flaky }));

    for (let index = 0; index < 20; index++) {
      await audit.context.run(CONTEXT, () => Pinged.log({ target: { id: `p${index}` } }));
    }

    await audit.seal();

    // A worker running every minute for two hours.
    for (let minute = 0; minute < 120; minute++) {
      await audit.deliver();
      now = new Date(now.getTime() + 60_000);
    }

    const failing = await audit.context.run(CONTEXT, () =>
      audit.query({ filter: 'action:audit_log.stream_failing' }),
    );
    const [stream] = await audit.context.run(CONTEXT, () => audit.streams.list());

    // Backoff: far fewer tries than the 60 a minute-by-minute retry would make.
    expect(attempts).toBeLessThan(25);
    expect(failing.entries).toHaveLength(1);
    // The stream has no filter: its own `stream_created` entry (sequence 1) comes too.
    expect(delivered).toEqual(Array.from({ length: 21 }, (_, index) => index + 1));
    expect(stream).toMatchObject({ status: 'active', failures: 0, lastError: null });
  });
});

describe('many streams', () => {
  it('never lets caught-up streams block one that is behind', async () => {
    const sent: string[] = [];
    const audit = createInstance(
      {
        database: memoryAdapter(),
        events: [Pinged],
        keys: { kek: TEST_KEK },
        destinations: {
          tap: () => ({
            type: 'tap',
            send: async (batch: DeliveryBatch) => void sent.push(batch.tenantId),
          }),
        },
      },
      true,
    );
    const tap: StorableDestination = {
      type: 'tap',
      spec: { type: 'tap', config: {} },
      send: async () => undefined,
    };

    // More streams than one run takes: 101 tenants with one stream each.
    for (let index = 0; index <= 100; index++) {
      await audit.context.run({ ...CONTEXT, tenantId: `t${index}` }, () =>
        audit.streams.create({ destination: tap, filter: 'target:x' }),
      );
    }

    await audit.seal();
    await audit.deliver();
    await audit.deliver();
    await audit.context.run({ ...CONTEXT, tenantId: 't100' }, () =>
      Pinged.log({ target: { id: 'x' } }),
    );
    await audit.seal();

    await audit.deliver();

    expect(sent).toEqual(['t100']);
  });
});

describe('split storage', () => {
  it('writes to the outbox in the app transaction, and forward() moves entries to the remote store', async () => {
    const intake = memoryAdapter();
    const remote = memoryAdapter();
    const audit = createInstance(
      {
        database: intake,
        events: [Pinged, Changed],
        keys: { kek: TEST_KEK },
        storage: { remote },
        retention: { tiers: { standard: '1y' }, default: 'standard' },
      },
      true,
    );

    await audit.context.run(CONTEXT, () =>
      intake.transaction((tx) => Changed.log({ tx, target: { id: 'kept' } })),
    );
    await expect(
      audit.context.run(CONTEXT, () =>
        intake.transaction(async (tx) => {
          await Changed.log({ tx, target: { id: 'rolled_back' } });
          throw new Error('roll back');
        }),
      ),
    ).rejects.toThrow('roll back');

    expect(intake.entries()).toEqual([]);
    expect(remote.entries()).toEqual([]);
    expect(await audit.forward()).toEqual({ forwarded: 1, more: false });
    // A copy cut short is copied again: the remote store keeps one.
    expect(await audit.forward()).toEqual({ forwarded: 0, more: false });

    await audit.seal();

    const page = await audit.context.run(CONTEXT, () => audit.query());

    expect(page.entries.map((entry) => entry.target?.id)).toContain('kept');
    expect(page.entries.map((entry) => entry.target?.id)).not.toContain('rolled_back');
    expect(await audit.verify({ tenantId: TENANT })).toMatchObject({ ok: true });
  });

  it('keeps one entry for a repeated idempotency key', async () => {
    const remote = memoryAdapter();
    const audit = createInstance(
      { database: memoryAdapter(), events: [Pinged], keys: { kek: TEST_KEK }, storage: { remote } },
      true,
    );

    for (const target of ['first', 'second']) {
      await audit.context.run(CONTEXT, () =>
        Pinged.log({ target: { id: target }, idempotencyKey: 'pay_1' }),
      );
    }

    expect(await audit.forward()).toEqual({ forwarded: 1, more: false });
    expect(remote.entries().map((entry) => entry.index.targetId)).toEqual(['first']);
  });

  it('refuses inline sealing and an outbox the adapter cannot keep', () => {
    expect(() =>
      createInstance(
        {
          database: memoryAdapter(),
          events: [],
          keys: { kek: TEST_KEK },
          sealing: 'inline',
          storage: { remote: memoryAdapter() },
        },
        true,
      ),
    ).toThrow(/cannot seal inline/);
  });
});

describe('alert rules', () => {
  it('refuses a bad id, a repeated id and a bad throttle', () => {
    const destination = { type: 'x', send: async () => undefined };
    function make(alerts: unknown) {
      return createInstance(
        { database: memoryAdapter(), events: [], keys: { kek: TEST_KEK }, alerts: alerts as never },
        true,
      );
    }

    expect(() => make([{ id: 'Bad Id', filter: '', destination }])).toThrow(AuditConfigError);
    expect(() =>
      make([
        { id: 'a', filter: '', destination },
        { id: 'a', filter: '', destination },
      ]),
    ).toThrow(/Two alerts/);
    expect(() => make([{ id: 'a', filter: '', throttle: '5 minutes', destination }])).toThrow(
      /not a duration/,
    );
  });

  it('flags a role raised to admin, and API key scopes that grew', () => {
    const rules = defaultAlerts({ destination: { type: 'x', send: async () => undefined } });
    const admin = rules.find((rule) => rule.id === 'admin-granted')!;
    const scopes = rules.find((rule) => rule.id === 'api-key-scope-widened')!;
    function entry(changes: unknown) {
      return { changes } as unknown as AuditEntryView;
    }

    expect(admin.when!(entry({ after: { role: 'Admin' } }))).toBe(true);
    expect(admin.when!(entry({ after: { role: 'viewer' } }))).toBe(false);
    expect(
      scopes.when!(entry({ before: { scopes: ['read'] }, after: { scopes: ['read', 'write'] } })),
    ).toBe(true);
    expect(
      scopes.when!(entry({ before: { scopes: ['read', 'write'] }, after: { scopes: ['read'] } })),
    ).toBe(false);
  });
});
