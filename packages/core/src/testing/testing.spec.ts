import { describe, expect, it } from 'vitest';
import { ALL_EVENTS, LoginFailed, MemberRoleUpdated, MonitorPaused } from '../_test/events.ts';
import { diff } from '../diff.ts';
import { AuditError } from '../errors.ts';
import { createTestAudit, TEST_NOW } from './index.ts';

const context = { tenantId: 'tenant_acme', actor: { type: 'user' as const, id: 'usr_zoe' } };

/** App code under test: it has its own database transaction and knows nothing about tests. */
async function changeRole(appTx: object, memberId: string): Promise<void> {
  await MemberRoleUpdated.log({
    tx: appTx,
    target: { id: memberId },
    affectedUser: { id: 'usr_ada' },
    changes: diff({ role: 'viewer' as const }, { role: 'admin' as const }),
  });
}

describe('createTestAudit', () => {
  it('records what app code logs, with its own tx, and matches it', async () => {
    const t = createTestAudit({ events: ALL_EVENTS });

    await t.run(context, () => changeRole({ appTransaction: true }, 'mem_1'));

    const entry = await t.expectLogged(MemberRoleUpdated, {
      outcome: 'allowed',
      changes: { fields: ['role'] },
      target: { id: /^mem_/ },
    });

    expect(entry.recordedAt).toBe(TEST_NOW.toISOString());
  });

  it('matches denials by reason', async () => {
    const t = createTestAudit({ events: ALL_EVENTS });

    await t.run(context, () =>
      MemberRoleUpdated.deny({
        target: { id: 'mem_1' },
        affectedUser: { id: 'usr_ada' },
        reason: 'scope members:write not granted',
      }),
    );

    await t.expectDenied(MemberRoleUpdated, { reason: /scope/ });
    await expect(t.expectDenied(MemberRoleUpdated, { reason: /quota/ })).rejects.toThrow(
      AuditError,
    );
  });

  it('says what was written when nothing matches', async () => {
    const t = createTestAudit({ events: ALL_EVENTS });

    await t.run({ ...context, actor: { type: 'anonymous' } }, () =>
      LoginFailed.log({ metadata: { username: 'x' } }),
    );

    await expect(t.expectLogged(MonitorPaused)).rejects.toThrow(/auth\.login_failed \(allowed\)/);
  });

  it('checks that nothing was logged', async () => {
    const t = createTestAudit({ events: ALL_EVENTS });

    await t.expectNothingLogged();
    await t.run(context, () => changeRole({}, 'mem_1'));
    await expect(t.expectNothingLogged()).rejects.toThrow(/member.role_updated/);
  });

  it('gives each test a fresh instance that takes over the events', async () => {
    const first = createTestAudit({ events: ALL_EVENTS });
    const second = createTestAudit({ events: ALL_EVENTS });

    await second.run(context, () => changeRole({}, 'mem_1'));

    await first.expectNothingLogged();
    await second.expectLogged(MemberRoleUpdated);
  });
});
