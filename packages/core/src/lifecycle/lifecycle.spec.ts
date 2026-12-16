import { afterEach, describe, expect, it, vi } from 'vitest';
import * as z from 'zod';
import { MemberRoleUpdated } from '~/_test/events.ts';
import { auditeur, createInstance } from '~/auditeur.ts';
import { diff } from '~/diff.ts';
import { defineEvent } from '~/events/index.ts';
import { PurgedSequences } from '~/integrity/walk.ts';
import { memoryAdapter } from '~/memory/adapter.ts';
import { TEST_KEK } from '~/testing/index.ts';
import { cutoff } from './retention.ts';

const TENANT = 'tenant_acme';
const ZOE = { id: 'usr_zoe', email: 'zoe@example.com', name: 'Zoë' };
const ADA = { id: 'usr_ada', email: 'ada@example.com', name: 'Ada' };
const CONTEXT = { tenantId: TENANT, actor: { type: 'user' as const, user: ZOE } };

afterEach(() => {
  vi.restoreAllMocks();
});

describe('retention', () => {
  it('counts months and years back on the calendar, never past the end of a month', () => {
    expect(cutoff('2026-03-31T10:00:00.000Z', '1m')).toBe('2026-02-28T10:00:00.000Z');
    expect(cutoff('2028-02-29T00:00:00.000Z', '1y')).toBe('2027-02-28T00:00:00.000Z');
    expect(cutoff('2026-03-10T00:00:00.000Z', '90d')).toBe('2025-12-10T00:00:00.000Z');
    expect(cutoff('2026-03-10T00:00:00.000Z', '2w')).toBe('2026-02-24T00:00:00.000Z');
  });

  it('refuses a bad duration, an unknown default, and an event in a tier it does not list', () => {
    const database = memoryAdapter();
    function make(retention: { tiers: Record<string, string>; default: string }) {
      return createInstance({ database, events: {}, keys: { kek: TEST_KEK }, retention }, true);
    }

    expect(() => make({ tiers: { standard: '1 year' }, default: 'standard' })).toThrow(
      /not a duration/,
    );
    expect(() => make({ tiers: { standard: '1y' }, default: 'noisy' })).toThrow(
      /retention.default/,
    );

    const Noisy = defineEvent('page.opened', { standalone: true, tier: 'noisy' });

    expect(() =>
      createInstance(
        {
          database,
          events: { Noisy },
          keys: { kek: TEST_KEK },
          retention: { tiers: { standard: '1y' }, default: 'standard' },
        },
        true,
      ),
    ).toThrow(/tier "noisy" is not in retention.tiers/);
  });

  it('stores the tier an entry was written under, and reports what a purge leaves', async () => {
    const database = memoryAdapter();
    const Noisy = defineEvent('page.opened', { standalone: true, tier: 'noisy' });
    const Plain = defineEvent('page.closed', { standalone: true });
    const app = auditeur({
      database,
      events: { Noisy, Plain },
      keys: { kek: TEST_KEK },
      retention: { tiers: { standard: '1y', noisy: '30d' }, default: 'standard' },
    });

    const plain = await app.context.run(CONTEXT, () => app.log.Plain({}));

    await app.context.run(CONTEXT, () => app.log.Noisy({}));
    await app.seal();
    expect(plain.tier).toBe('standard');

    // As the CLI builds it: no events, and only the tiers it was told about.
    const job = auditeur({
      database,
      events: {},
      keys: { kek: TEST_KEK },
      retention: { tiers: { long: '7y' }, default: 'long' },
    });
    const purged = await job.context.run(CONTEXT, () => job.purge({ dryRun: true }));
    const report = await job.context.run(CONTEXT, () => job.retentionReport());
    const left = [
      { tier: 'noisy', count: 1, oldest: expect.any(String) },
      { tier: 'standard', count: 1, oldest: expect.any(String) },
    ];

    expect(purged.unknownTiers).toEqual(left);
    expect(report.unknownTiers).toEqual(left);
  });

  it('warns once, when the sealer first runs, if no retention was chosen', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const audit = auditeur({ database: memoryAdapter(), events: {}, keys: { kek: TEST_KEK } });

    expect(warn).not.toHaveBeenCalled();

    await audit.seal();
    await audit.seal();

    expect(warn).toHaveBeenCalledOnce();
    expect(warn.mock.calls[0]![0]).toMatch(/No retention option/);
  });
});

describe('access events and dev checks', () => {
  it('logs one view per actor and person per window', async () => {
    const ProfileViewed = defineEvent('member.profile_viewed', {
      standalone: true,
      affectedUser: 'required',
      access: { windowMinutes: 15 },
    });
    const database = memoryAdapter();
    const audit = createInstance(
      { database, events: { ProfileViewed }, keys: { kek: TEST_KEK } },
      true,
    );
    function view(who: typeof ADA) {
      return audit.context.run(CONTEXT, () => audit.log.ProfileViewed({ affectedUser: who }));
    }

    await view(ADA);
    await view(ADA);
    await view({ id: 'usr_bob', email: 'bob@example.com', name: 'Bob' });
    // A refused look is never folded into an allowed one.
    await audit.context.run(CONTEXT, () =>
      audit.deny.ProfileViewed({ affectedUser: ADA, reason: 'not their team' }),
    );

    expect(database.entries().map((entry) => entry.index.outcome)).toEqual([
      'allowed',
      'allowed',
      'denied',
    ]);
  });

  it('refuses an access event with no person and no target to count views by', () => {
    expect(() => defineEvent('report.viewed', { standalone: true, access: true })).toThrow(
      /access needs an affectedUser or a target/,
    );
  });

  it('finds a purged sequence when purge records overlap', () => {
    const purged = new PurgedSequences([
      { ranges: [[1, 1000]] },
      { ranges: [[10, 20]] },
      { ranges: [[30, 40]] },
      { ranges: [[1002, 1003]] },
    ]);

    expect([25, 1000, 1001, 1002].map((sequence) => purged.has(sequence))).toEqual([
      true,
      true,
      false,
      true,
    ]);
  });

  it('warns once per field, with dev only, about personal data stored with no marker', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const Contact = defineEvent('contact.saved', {
      standalone: true,
      metadata: z.object({ email: z.string() }),
    });

    for (const dev of [false, true]) {
      const audit = createInstance(
        { database: memoryAdapter(), events: { Contact }, keys: { kek: TEST_KEK }, dev },
        true,
      );

      for (let i = 0; i < 2; i++) {
        await audit.context.run(CONTEXT, () =>
          audit.log.Contact({ metadata: { email: 'ada@example.com' } }),
        );
      }
    }

    expect(warn).toHaveBeenCalledOnce();
    expect(warn.mock.calls[0]![0]).toMatch(/contact.saved: metadata.email looks like an email/);
  });
});

describe('audit.exportForSubject()', () => {
  it('decrypts only that person’s data, groups by action, and logs the export', async () => {
    const database = memoryAdapter();
    const audit = createInstance(
      { database, events: { MemberRoleUpdated }, keys: { kek: TEST_KEK } },
      true,
    );

    await audit.context.run(CONTEXT, () =>
      database.transaction((tx) =>
        audit.log.MemberRoleUpdated({
          tx,
          target: { id: ADA.id, name: 'Member' },
          affectedUser: ADA,
          changes: diff({ role: 'viewer' as const }, { role: 'admin' as const }),
        }),
      ),
    );

    let text = '';

    await audit.context.run(CONTEXT, async () => {
      for await (const chunk of audit.exportForSubject({ subjectId: ADA.id })) text += chunk;
    });

    const document = JSON.parse(text) as {
      subjectId: string;
      count: number;
      actions: Record<string, Array<{ actor: unknown; affectedUser: unknown }>>;
    };
    const [entry] = document.actions['member.role_updated']!;

    expect(document).toMatchObject({ subjectId: ADA.id, count: 1 });
    expect(entry!.affectedUser).toEqual(ADA);
    // Zoë did it: her name and email are hers, not Ada's, so they stay hidden.
    expect(entry!.actor).toEqual({
      type: 'user',
      user: { id: ZOE.id, email: { $redacted: 'pii' }, name: { $redacted: 'pii' } },
    });

    const logged = database
      .entries()
      .filter((row) => row.index.action === 'audit_log.subject_exported');

    // A reader `authorize` masks personal data for gets it masked here too.
    const masked = createInstance(
      {
        database,
        events: {},
        keys: { kek: TEST_KEK },
        authorize: () => ({ allow: true, pii: 'mask' }),
      },
      true,
    );
    let maskedText = '';

    await masked.context.run(CONTEXT, async () => {
      for await (const chunk of masked.exportForSubject({ subjectId: ADA.id })) maskedText += chunk;
    });

    expect(maskedText).toContain('member.role_updated');
    expect(maskedText).not.toContain(ADA.email);

    expect(logged).toHaveLength(1);
    expect(logged[0]!.index.affectedUserId).toBe(ADA.id);
    expect(new TextDecoder().decode(logged[0]!.body)).not.toContain('ada@example.com');
  });
});
