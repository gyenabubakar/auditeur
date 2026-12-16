import { describe, expect, it, vi } from 'vitest';
import { createInstance } from '~/auditeur.ts';
import { importKek } from '~/crypto.ts';
import { AuditConfigError, AuditValidationError } from '~/errors.ts';
import { defineEvent } from '~/events/index.ts';
import { generateSigningKey } from '~/integrity/signing.ts';
import { memoryAdapter } from '~/memory/adapter.ts';
import { TEST_KEK } from '~/testing/index.ts';
import type { AuditEntryView } from '~/query/view.ts';
import { defaultAlerts } from './alerts.ts';
import type { DeliveryBatch, StorableDestination } from './types.ts';

const TENANT = 'tenant_acme';
const CONTEXT = { tenantId: TENANT, actor: { type: 'system' as const, name: 'test' } };
const Pinged = defineEvent('probe.pinged', { standalone: true, target: 'probe' });
const Changed = defineEvent('probe.changed', { target: 'probe', affectedUser: 'optional' });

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
        events: { Pinged },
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
      await audit.context.run(CONTEXT, () => audit.log.Pinged({ target: { id: `p${index}` } }));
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

describe('run limits', () => {
  it('refuses a seal, delivery or forward limit that is not a whole number of 1 or more', async () => {
    const audit = createInstance(
      { database: memoryAdapter(), events: { Pinged }, keys: { kek: TEST_KEK } },
      true,
    );

    for (const limit of [0, -1, 1.5, Number.NaN]) {
      await expect(audit.seal({ limit })).rejects.toThrow(AuditValidationError);
      expect(() => audit.startSealer({ limit })).toThrow(AuditValidationError);
      await expect(audit.deliver({ limit })).rejects.toThrow(AuditValidationError);
      expect(() => audit.startDelivery({ limit })).toThrow(AuditValidationError);
    }
  });
});

describe('many streams', () => {
  it('never lets caught-up streams block one that is behind', async () => {
    const sent: string[] = [];
    const audit = createInstance(
      {
        database: memoryAdapter(),
        events: { Pinged },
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
      audit.log.Pinged({ target: { id: 'x' } }),
    );
    await audit.seal();

    await audit.deliver();

    expect(sent).toEqual(['t100']);
  });
});

describe('a destination that hangs', () => {
  it('does not keep the streams of other tenants waiting', async () => {
    const sent: string[] = [];
    const audit = createInstance(
      {
        database: memoryAdapter(),
        events: { Pinged },
        keys: { kek: TEST_KEK },
        destinations: {
          hung: () => ({ type: 'hung', send: () => new Promise<void>(() => {}) }),
          tap: () => ({
            type: 'tap',
            send: async (batch: DeliveryBatch) => void sent.push(batch.tenantId),
          }),
        },
      },
      true,
    );
    function stored(type: string): StorableDestination {
      return { type, spec: { type, config: {} }, send: async () => undefined };
    }

    await audit.context.run({ ...CONTEXT, tenantId: 'a' }, () =>
      audit.streams.create({ destination: stored('hung'), filter: 'target:x' }),
    );
    await audit.context.run({ ...CONTEXT, tenantId: 'b' }, () =>
      audit.streams.create({ destination: stored('tap'), filter: 'target:x' }),
    );
    await audit.context.run({ ...CONTEXT, tenantId: 'a' }, () =>
      audit.log.Pinged({ target: { id: 'x' } }),
    );
    await audit.context.run({ ...CONTEXT, tenantId: 'b' }, () =>
      audit.log.Pinged({ target: { id: 'x' } }),
    );
    await audit.seal();

    void audit.deliver();

    await vi.waitFor(() => expect(sent).toEqual(['b']));
  });

  it('backs off a failing alert instead of sending it again on every run', async () => {
    let now = new Date('2026-03-01T00:00:00.000Z');
    let attempts = 0;
    const audit = createInstance(
      {
        database: memoryAdapter({ clock: () => now }),
        events: { Pinged },
        keys: { kek: TEST_KEK },
        alerts: [
          {
            id: 'pings',
            filter: 'action:probe.pinged',
            destination: {
              type: 'down',
              send: async () => {
                attempts += 1;
                throw new Error('HTTP 500');
              },
            },
          },
        ],
      },
      true,
    );

    await audit.deliver();
    await audit.context.run(CONTEXT, () => audit.log.Pinged({ target: { id: 'x' } }));
    await audit.seal();

    for (let run = 0; run < 5; run++) await audit.deliver();

    expect(attempts).toBe(1);

    now = new Date(now.getTime() + 20 * 60_000);
    await audit.deliver();

    expect(attempts).toBe(2);
  });
});

/** An adapter whose every call fails while `down` is set, as a database that cannot be reached. */
function reachable<T extends object>(adapter: T): { adapter: T; down: boolean } {
  const state = {
    down: false,
    adapter: new Proxy(adapter, {
      get(target, property, receiver) {
        const value = Reflect.get(target, property, receiver);

        if (typeof value !== 'function') return value;

        return (...args: unknown[]) => {
          if (state.down) throw new Error('connect ECONNREFUSED 10.0.0.9:5432');

          return value.apply(target, args);
        };
      },
    }),
  };

  return state;
}

describe('split storage', () => {
  it('refuses a forward limit that is not a whole number of 1 or more', async () => {
    const audit = createInstance(
      {
        database: memoryAdapter(),
        events: { Pinged },
        keys: { kek: TEST_KEK },
        storage: { log: memoryAdapter() },
        retention: { tiers: { standard: '1y' }, default: 'standard' },
      },
      true,
    );

    for (const limit of [0, -1, 1.5, Number.NaN]) {
      await expect(audit.forward({ limit })).rejects.toThrow(AuditValidationError);
      expect(() => audit.startForwarder({ limit })).toThrow(AuditValidationError);
    }
  });

  it('writes to the outbox in the app transaction, and forward() moves entries to the log database', async () => {
    const intake = memoryAdapter();
    const remote = memoryAdapter();
    const audit = createInstance(
      {
        database: intake,
        events: { Pinged, Changed },
        keys: { kek: TEST_KEK },
        storage: { log: remote },
        retention: { tiers: { standard: '1y' }, default: 'standard' },
      },
      true,
    );

    await audit.context.run(CONTEXT, () =>
      intake.transaction((tx) => audit.log.Changed({ tx, target: { id: 'kept' } })),
    );
    await expect(
      audit.context.run(CONTEXT, () =>
        intake.transaction(async (tx) => {
          await audit.log.Changed({ tx, target: { id: 'rolled_back' } });
          throw new Error('roll back');
        }),
      ),
    ).rejects.toThrow('roll back');

    expect(intake.entries()).toEqual([]);
    expect(remote.entries()).toEqual([]);
    expect(await audit.forward()).toEqual({ forwarded: 1, more: false });
    // A copy cut short is copied again: the log database keeps one.
    expect(await audit.forward()).toEqual({ forwarded: 0, more: false });

    await audit.seal();

    const page = await audit.context.run(CONTEXT, () => audit.query());

    expect(page.entries.map((entry) => entry.target?.id)).toContain('kept');
    expect(page.entries.map((entry) => entry.target?.id)).not.toContain('rolled_back');
    expect(await audit.verify({ tenantId: TENANT })).toMatchObject({ ok: true });
  });

  it('counts what waits in the outbox in health(), and warns when it waits too long', async () => {
    let now = new Date('2026-03-01T00:00:00.000Z');
    const intake = memoryAdapter({ clock: () => now });
    const audit = createInstance(
      {
        database: intake,
        events: { Pinged },
        keys: { kek: TEST_KEK },
        storage: { log: memoryAdapter({ clock: () => now }) },
      },
      true,
    );

    await audit.context.run(CONTEXT, () => audit.log.Pinged({ target: { id: 'waiting' } }));
    now = new Date(now.getTime() + 2 * 60_000);

    const waiting = await audit.health();

    expect(waiting.outbox).toEqual({ pending: 1, oldestPendingMs: 2 * 60_000 });
    expect(waiting.warnings).toContainEqual(
      expect.stringMatching(/^The oldest of 1 outbox entry has waited over a minute/),
    );

    await audit.forward();

    const after = await audit.health();

    expect(after.outbox).toEqual({ pending: 0, oldestPendingMs: null });
    expect(after.warnings.join()).not.toMatch(/outbox/);
  });

  it('keeps one entry for a repeated idempotency key', async () => {
    const remote = memoryAdapter();
    const audit = createInstance(
      {
        database: memoryAdapter(),
        events: { Pinged },
        keys: { kek: TEST_KEK },
        storage: { log: remote },
      },
      true,
    );

    for (const target of ['first', 'second']) {
      await audit.context.run(CONTEXT, () =>
        audit.log.Pinged({ target: { id: target }, idempotencyKey: 'pay_1' }),
      );
    }

    expect(await audit.forward()).toEqual({ forwarded: 1, more: false });
    expect(remote.entries().map((entry) => entry.index.targetId)).toEqual(['first']);
  });

  it('refuses inline sealing, one adapter for both databases, and the old option shape', () => {
    function make(storage: unknown, sealing?: 'inline') {
      const database = memoryAdapter();

      return () =>
        createInstance(
          {
            database,
            events: {},
            keys: { kek: TEST_KEK },
            storage: (storage === 'same' ? { log: database } : storage) as never,
            ...(sealing === undefined ? {} : { sealing }),
          },
          true,
        );
    }

    expect(make({ log: memoryAdapter() }, 'inline')).toThrow(/cannot seal inline/);
    expect(make('same')).toThrow(/same adapter as database/);
    expect(make({ remote: memoryAdapter() })).toThrow(/storage must be \{ log \}/);
  });

  it('commits app writes while the log database is down, and forwards them once it is back', async () => {
    const app = memoryAdapter();
    const log = reachable(memoryAdapter());
    const Coalesced = defineEvent('probe.burst', {
      standalone: true,
      target: 'probe',
      coalesce: { key: (e) => [e.target?.id], after: 1, window: '1h' },
    });
    const audit = createInstance(
      {
        database: app,
        events: { Changed, Coalesced },
        keys: { kek: TEST_KEK },
        storage: { log: log.adapter },
      },
      true,
    );
    const lin = { id: 'usr_lin', email: 'lin@acme.dev' };

    log.down = true;

    await audit.context.run(CONTEXT, () =>
      app.transaction(async (tx) => {
        await audit.log.Changed({ tx, target: { id: 'm1' }, affectedUser: lin });
        await audit.log.Coalesced({ tx, target: { id: 'b' } });
        await audit.log.Coalesced({ tx, target: { id: 'b' } });
      }),
    );

    await expect(audit.forward()).rejects.toThrow(/ECONNREFUSED/);
    expect(await app.intakeHealth!()).toMatchObject({ pending: 2 });

    log.down = false;

    expect(await audit.forward()).toEqual({ forwarded: 2, more: false });
    await audit.seal();

    const page = await audit.context.run(CONTEXT, () => audit.query());
    const changed = page.entries.find((entry) => entry.action === 'probe.changed');

    expect(changed?.affectedUser).toMatchObject({ id: 'usr_lin', email: 'lin@acme.dev' });
    expect(page.entries.filter((entry) => entry.action === 'probe.burst')).toHaveLength(1);
  });

  it('keeps a rolled-back write out of the key store and the coalescing count', async () => {
    let now = new Date();
    const app = memoryAdapter({ clock: () => now });
    const Coalesced = defineEvent('probe.burst', {
      standalone: true,
      target: 'probe',
      coalesce: { key: (e) => [e.target?.id], after: 1, window: '1m' },
    });
    const audit = createInstance(
      {
        database: app,
        events: { Changed, Coalesced },
        keys: { kek: TEST_KEK },
        storage: { log: memoryAdapter({ clock: () => now }) },
      },
      true,
    );
    const keys = app.keyStore(await importKek(TEST_KEK));

    await audit.context.run(CONTEXT, async () => {
      await app.transaction(async (tx) => {
        await audit.log.Coalesced({ tx, target: { id: 'b' } });
        await audit.log.Coalesced({ tx, target: { id: 'b' } });
      });
      await expect(
        app.transaction(async (tx) => {
          await audit.log.Changed({ tx, target: { id: 'm1' }, affectedUser: { id: 'usr_gone' } });
          await audit.log.Coalesced({ tx, target: { id: 'b' } });
          throw new Error('roll back');
        }),
      ).rejects.toThrow('roll back');
    });

    expect(await keys.subjectKids(TENANT, 'usr_gone')).toEqual([]);

    // The window ends: deliver() writes its summary to the outbox, next to the counter.
    now = new Date(now.getTime() + 2 * 60_000);
    await audit.deliver();
    expect(await audit.forward()).toEqual({ forwarded: 2, more: false });
    await audit.seal();

    const [summary] = (
      await audit.context.run(CONTEXT, () =>
        audit.query({ filter: { action: ['audit_log.coalesced'] } }),
      )
    ).entries;

    expect(summary?.metadata).toMatchObject({ count: 2, written: 1, heldBack: 1 });
  });

  it('erases and purges with the keys in the app database', async () => {
    let now = new Date('2026-03-01T00:00:00.000Z');
    const app = memoryAdapter({ clock: () => now });
    const log = memoryAdapter({ clock: () => now });
    const Viewed = defineEvent('probe.viewed', {
      standalone: true,
      target: 'probe',
      affectedUser: 'optional',
    });
    const audit = createInstance(
      {
        database: app,
        events: { Viewed },
        keys: { kek: TEST_KEK },
        storage: { log },
        signing: { current: { keyId: 'sig_1', privateKey: await generateSigningKey() } },
        retention: { tiers: { short: '1d' }, default: 'short' },
      },
      true,
    );

    const keys = app.keyStore(await importKek(TEST_KEK));

    function person(id: string) {
      return { id, email: `${id}@acme.dev` };
    }

    async function read(id: string) {
      const page = await audit.context.run(CONTEXT, () =>
        audit.query({ filter: { affectedUser: [id], action: ['probe.viewed'] } }),
      );

      return page.entries[0];
    }

    await audit.context.run(CONTEXT, async () => {
      await audit.log.Viewed({ target: { id: 'v1' }, affectedUser: person('usr_ada') });
      await audit.log.Viewed({ target: { id: 'v2' }, affectedUser: person('usr_bo') });
      await audit.log.Viewed({ target: { id: 'v3' }, affectedUser: person('usr_cy') });
    });
    await audit.forward();
    await audit.seal();

    const receipt = await audit.context.run(CONTEXT, () => audit.erase({ subjectId: 'usr_ada' }));

    expect(receipt.kidsDestroyed).toEqual(await keys.subjectKids(TENANT, 'usr_ada'));
    expect(receipt.kidsDestroyed).toHaveLength(1);
    expect((await read('usr_ada'))?.affectedUser?.email).toEqual({ $redacted: 'erased' });

    // Bo is in an entry still in the outbox when the purge runs: his key stays.
    now = new Date(now.getTime() + 2 * 86_400_000);
    await audit.context.run(CONTEXT, () =>
      audit.log.Viewed({ target: { id: 'v4' }, affectedUser: person('usr_bo') }),
    );

    const report = await audit.context.run(CONTEXT, () => audit.purge());

    expect(report.tiers[0]).toMatchObject({ tier: 'short', deleted: 3 });
    expect(await keys.subjectKids(TENANT, 'usr_cy')).toEqual([]);
    expect(await keys.subjectKids(TENANT, 'usr_bo')).toHaveLength(1);

    await audit.forward();
    await audit.seal();
    expect((await read('usr_bo'))?.affectedUser?.email).toBe('usr_bo@acme.dev');
  });
});

describe('alert rules', () => {
  it('refuses a bad id, a repeated id and a bad throttle', () => {
    const destination = { type: 'x', send: async () => undefined };
    function make(alerts: unknown) {
      return createInstance(
        { database: memoryAdapter(), events: {}, keys: { kek: TEST_KEK }, alerts: alerts as never },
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

  it('refuses a filter with a typo, naming the rule', () => {
    const destination = { type: 'x', send: async () => undefined };

    expect(() =>
      createInstance(
        {
          database: memoryAdapter(),
          events: {},
          keys: { kek: TEST_KEK },
          alerts: [{ id: 'typo', filter: 'actiom:foo', destination }],
        },
        true,
      ),
    ).toThrow(/Alert typo: the filter is not valid/);
  });

  it('keeps the state-change defaults to entries that were allowed', () => {
    const rules = defaultAlerts({ destination: { type: 'x', send: async () => undefined } });

    for (const id of ['admin-granted', 'mfa-disabled', 'api-key-scope-widened']) {
      expect(rules.find((rule) => rule.id === id)!.filter).toContain('outcome:allowed');
    }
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

    expect(admin.when!(entry({ after: { role: 'member,admin' } }))).toBe(true);
    expect(admin.when!(entry({ after: { role: 'Member, Owner' } }))).toBe(true);
    expect(admin.when!(entry({ after: { role: 'member,administrator' } }))).toBe(false);
    expect(
      scopes.when!(entry({ before: { scopes: ['read'] }, after: { scopes: ['read', 'write'] } })),
    ).toBe(true);
    expect(
      scopes.when!(entry({ before: { scopes: ['read', 'write'] }, after: { scopes: ['read'] } })),
    ).toBe(false);
  });
});
