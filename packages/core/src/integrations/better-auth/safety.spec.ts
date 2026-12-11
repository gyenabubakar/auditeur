/**
 * The mistakes found in another better-auth audit plugin (better-auth-audit-logs 0.4.0), checked
 * against this one with a real better-auth.
 */
import { describe, expect, it } from 'vitest';
import { HEADERS, ORIGIN, setup, TENANT } from './_test/setup.ts';

describe('the auditeur() plugin, against what other audit plugins get wrong', () => {
  it('writes nothing for reads: GET endpoints, server reads and its own endpoint', async () => {
    const t = setup();
    const ada = await t.signUp('Ada');

    t.take();

    for (const path of ['get-session', 'list-sessions', 'list-accounts', 'auditeur/activity']) {
      const response = await t.auth.handler(
        new Request(`${ORIGIN}/api/auth/${path}`, { headers: ada.headers }),
      );

      expect(response.status, path).toBe(200);
    }

    await t.auth.api.getSession({ headers: ada.headers });
    await t.auth.api.listSessions({ headers: ada.headers });

    expect(t.take()).toEqual([]);
  });

  it('never stores a password or a code, wherever it sits in the request body', async () => {
    const t = setup({ options: { user: { deleteUser: { enabled: true } } } });
    const secrets = ['first-secret-1', 'nested-secret-2', 'second-secret-3', 'third-secret-4'];
    const ada = await t.signUp('Ada');

    await t.auth.handler(
      new Request(`${ORIGIN}/api/auth/sign-in/email`, {
        method: 'POST',
        headers: { ...HEADERS, 'content-type': 'application/json' },
        body: JSON.stringify({
          email: ada.user.email,
          password: secrets[0],
          profile: { password: secrets[1], token: secrets[1] },
        }),
      }),
    );
    await t.auth.api.changePassword({
      body: { currentPassword: 'correct-horse-1', newPassword: secrets[2]! },
      headers: ada.headers,
    });
    await t.auth.api.deleteUser({ body: { password: secrets[2] }, headers: ada.headers });

    expect(t.written.map((entry) => entry.action)).toContain('auth.login_failed');

    const stored = JSON.stringify(
      await t.instance.bind({ tenantId: TENANT }).query({ limit: 1000 }),
    );

    for (const secret of [...secrets, 'correct-horse-1']) {
      expect(JSON.stringify(t.written)).not.toContain(secret);
      expect(stored).not.toContain(secret);
    }
  });

  it('gives the browser no way to write an entry', async () => {
    const t = setup();
    const ada = await t.signUp('Ada');

    t.take();

    const response = await t.auth.handler(
      new Request(`${ORIGIN}/api/auth/auditeur/activity`, {
        method: 'POST',
        headers: { ...ada.headers, 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'auth.login_succeeded' }),
      }),
    );
    const endpoints = Object.values(t.auth.options.plugins!.at(-1)!.endpoints ?? {});

    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(endpoints.map((endpoint) => [endpoint.path, endpoint.options.method])).toEqual([
      ['/auditeur/activity', 'GET'],
    ]);
    expect(t.take()).toEqual([]);
  });

  it('fails the request when the entry cannot be written, and still ends a session', async () => {
    const t = setup({
      options: { user: { changeEmail: { enabled: true, updateEmailWithoutVerification: true } } },
    });
    const ada = await t.signUp('Ada');

    t.failWrites();

    // A failed write is never swallowed: from an endpoint hook, or a database hook.
    await expect(
      t.auth.api.changePassword({
        body: { currentPassword: 'correct-horse-1', newPassword: 'correct-horse-2' },
        headers: ada.headers,
      }),
    ).rejects.toThrow('The audit database is down');
    await expect(
      t.auth.api.changeEmail({ body: { newEmail: 'ada@new.example' }, headers: ada.headers }),
    ).rejects.toThrow('The audit database is down');
    await expect(
      t.auth.api.signUpEmail({
        body: { email: 'bob@example.com', password: 'correct-horse-1', name: 'Bob' },
      }),
    ).rejects.toThrow('The audit database is down');

    // Sign-out: the session ends first, so a person can always sign out.
    await expect(t.auth.api.signOut({ headers: ada.headers })).rejects.toThrow(
      'The audit database is down',
    );
    expect(await t.auth.api.getSession({ headers: ada.headers })).toBeNull();
  });

  it('keeps the chain whole when an account is deleted and the person erased', async () => {
    const t = setup({ options: { user: { deleteUser: { enabled: true } } } });
    const ada = await t.signUp('Ada');

    await t.signUp('Bob');
    await t.auth.api.deleteUser({ body: { password: 'correct-horse-1' }, headers: ada.headers });
    await t.instance.seal();
    await t.instance.erase({ tenantId: TENANT, subjectId: ada.user.id });
    await t.instance.seal();

    const report = await t.instance.verify({ tenantId: TENANT });

    expect(report).toMatchObject({ ok: true, problems: [] });
    expect(report.checked).toBeGreaterThan(5);
    expect(t.written.map((entry) => entry.action)).toContain('auth.user_deleted');
  });
});
