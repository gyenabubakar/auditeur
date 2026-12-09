import { admin } from 'better-auth/plugins';
import { describe, expect, it } from 'vitest';
import { HEADERS, setup, withCookies } from './_test/setup.ts';

/** Zoë is an admin; Ada is a user. */
async function adminSetup() {
  const t = setup({ plugins: [admin()] });
  const zoe = await t.signUp('Zoë', 'zoe@example.com');
  const ada = await t.signUp('Ada');
  const context = await t.auth.$context;

  // Outside a request: not logged.
  await context.internalAdapter.updateUser(zoe.user.id, { role: 'admin' });
  t.take();

  return { t, zoe, ada, context };
}

describe('the auditeur() plugin: admin', () => {
  it('records role changes, bans, a new password and ended sessions, as the admin', async () => {
    const { t, zoe, ada } = await adminSetup();
    const asZoe = zoe.headers;

    await t.call('setRole', { body: { userId: ada.user.id, role: 'admin' }, headers: asZoe });
    await t.call('banUser', {
      body: { userId: ada.user.id, banReason: 'Spam', banExpiresIn: 3600 },
      headers: asZoe,
    });
    await t.call('unbanUser', { body: { userId: ada.user.id }, headers: asZoe });
    await t.call('setUserPassword', {
      body: { userId: ada.user.id, newPassword: 'correct-horse-7' },
      headers: asZoe,
    });
    await t.call('revokeUserSessions', { body: { userId: ada.user.id }, headers: asZoe });

    const written = t.take();
    const actor = { type: 'user', user: { id: zoe.user.id, name: 'Zoë' } };

    expect(written.map((entry) => entry.action)).toEqual([
      'user.role_updated',
      'user.banned',
      'user.unbanned',
      'auth.password_changed',
      'auth.sessions_revoked',
    ]);
    expect(written.every((entry) => entry.affectedUser?.id === ada.user.id)).toBe(true);
    expect(written).toMatchObject(written.map(() => ({ actor })));
    expect(written[0]).toMatchObject({
      changes: { before: { role: 'user' }, after: { role: 'admin' } },
    });
    expect(written[1]!.metadata).toMatchObject({ reason: 'Spam' });

    expect(Date.parse(String(written[1]!.metadata.expiresAt))).toBeGreaterThan(Date.now());
    expect(written[3]).toMatchObject({ metadata: { reset: false } });
    expect(written[4]).toMatchObject({ metadata: { reason: 'admin' } });
  });

  it('records accounts an admin creates and removes', async () => {
    const { t, zoe } = await adminSetup();
    const created = await t.call<{ user: { id: string } }>('createUser', {
      body: { email: 'bob@example.com', password: 'correct-horse-1', name: 'Bob' },
      headers: zoe.headers,
    });

    await t.call('removeUser', { body: { userId: created.user.id }, headers: zoe.headers });

    expect(t.take()).toMatchObject([
      {
        action: 'auth.user_created',
        actor: { type: 'user', user: { id: zoe.user.id } },
        affectedUser: { id: created.user.id, name: 'Bob' },
        metadata: { method: 'admin' },
      },
      {
        action: 'auth.user_deleted',
        actor: { type: 'user', user: { id: zoe.user.id } },
        affectedUser: { id: created.user.id },
      },
    ]);
  });

  it('records impersonation, and what the admin does while acting as someone', async () => {
    const { t, zoe, ada } = await adminSetup();
    const started = await t.call<{ headers: Headers }>('impersonateUser', {
      body: { userId: ada.user.id },
      headers: zoe.headers,
      returnHeaders: true,
    });
    const asAda = withCookies(zoe.headers, started.headers);

    await t.auth.api.revokeOtherSessions({ headers: asAda });
    await t.call('stopImpersonating', { headers: asAda });

    const impersonation = {
      type: 'impersonation',
      operator: { id: zoe.user.id },
      subject: { id: ada.user.id },
    };

    expect(t.take()).toMatchObject([
      { action: 'impersonation.started', actor: impersonation, affectedUser: { id: ada.user.id } },
      { action: 'auth.sessions_revoked', actor: impersonation, affectedUser: { id: ada.user.id } },
      { action: 'impersonation.ended', actor: impersonation, affectedUser: { id: ada.user.id } },
    ]);
  });

  it('records better-auth lifting a ban that ended, when the user signs in', async () => {
    const { t, ada, context } = await adminSetup();

    await context.internalAdapter.updateUser(ada.user.id, {
      banned: true,
      banExpires: new Date(Date.now() - 1000),
    });
    await t.auth.api.signInEmail({
      body: { email: ada.user.email, password: 'correct-horse-1' },
      headers: new Headers(HEADERS),
    });

    expect(t.take()).toMatchObject([
      {
        action: 'user.unbanned',
        actor: { type: 'system', name: 'better-auth' },
        affectedUser: { id: ada.user.id },
      },
      { action: 'auth.login_succeeded' },
    ]);
  });
});
