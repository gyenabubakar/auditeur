import { twoFactor } from 'better-auth/plugins';
import { describe, expect, it } from 'vitest';
import { cookiesOf, HEADERS, setup, totp, withCookies } from './_test/setup.ts';

const PASSWORD = 'correct-horse-1';

describe('the auditeur() plugin: two-factor', () => {
  it('records two-factor as on only when the first code is right, and one sign-in after the code', async () => {
    const t = setup({ plugins: [twoFactor()] });
    const ada = await t.signUp('Ada');
    const enabled = await t.call<{ totpURI: string }>('enableTwoFactor', {
      body: { password: PASSWORD },
      headers: ada.headers,
    });

    // Set up, not on: the authenticator app has not proved anything yet.
    expect(t.take().map((entry) => entry.action)).toEqual([
      'auth.user_created',
      'auth.login_succeeded',
    ]);

    await t.call('verifyTOTP', {
      body: { code: await totp(enabled.totpURI) },
      headers: ada.headers,
    });

    const on = t.take();

    expect(on).toMatchObject([
      {
        action: 'auth.mfa_enabled',
        actor: { type: 'user', user: { id: ada.user.id } },
        affectedUser: { id: ada.user.id },
        metadata: { method: 'totp' },
      },
    ]);

    // A sign-in waits for its second factor. A wrong code is a failed sign-in.
    const challenge = await t.auth.api.signInEmail({
      body: { email: ada.user.email, password: PASSWORD },
      headers: new Headers(HEADERS),
      returnHeaders: true,
    });
    const pending = new Headers({ ...HEADERS, cookie: cookiesOf(challenge.headers) });

    expect(t.take()).toEqual([]);

    await t
      .call('verifyTOTP', { body: { code: '000000' }, headers: pending })
      .catch(() => undefined);

    expect(t.take()).toMatchObject([
      {
        action: 'auth.login_failed',
        actor: { type: 'anonymous' },
        affectedUser: { id: ada.user.id },
        metadata: { identifier: ada.user.email, reason: 'mfa_failed' },
      },
    ]);

    await t.call('verifyTOTP', { body: { code: await totp(enabled.totpURI) }, headers: pending });

    expect(t.take()).toMatchObject([
      {
        action: 'auth.login_succeeded',
        actor: { type: 'user', user: { id: ada.user.id } },
        metadata: { method: 'password', mfa: true },
      },
    ]);
  });

  it('records the wrong code that hits the limit as a blocked sign-in', async () => {
    const t = setup({ plugins: [twoFactor({ skipVerificationOnEnable: true })] });
    const ada = await t.signUp('Ada');

    await t.call('enableTwoFactor', { body: { password: PASSWORD }, headers: ada.headers });

    const challenge = await t.auth.api.signInEmail({
      body: { email: ada.user.email, password: PASSWORD },
      headers: new Headers(HEADERS),
      returnHeaders: true,
    });
    const pending = new Headers({ ...HEADERS, cookie: cookiesOf(challenge.headers) });

    t.take();

    let last = '';

    for (let i = 0; i < 6; i++) {
      await t
        .call('verifyTOTP', { body: { code: '000000' }, headers: pending })
        .catch((error: { body?: { code?: string } }) => {
          last = error.body?.code ?? '';
        });
    }

    const written = t.take().map((entry) => [entry.action, entry.metadata.reason]);

    expect(written).toHaveLength(6);

    // better-auth 1.7 locks the sign-in here. Some older versions never lock a TOTP code.
    if (['ACCOUNT_TEMPORARILY_LOCKED', 'TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE'].includes(last)) {
      expect(written.at(-1)).toEqual(['auth.login_blocked', 'account_locked']);
    } else {
      expect(written.at(-1)).toEqual(['auth.login_failed', 'mfa_failed']);
    }

    expect(written.slice(0, 5).every(([action]) => action === 'auth.login_failed')).toBe(true);
  });

  it('records new backup codes and turning two-factor off', async () => {
    const t = setup({ plugins: [twoFactor({ skipVerificationOnEnable: true })] });
    const ada = await t.signUp('Ada');

    const enabled = await t.call<{ headers: Headers }>('enableTwoFactor', {
      body: { password: PASSWORD },
      headers: ada.headers,
      returnHeaders: true,
    });

    // With skipVerificationOnEnable, it is on at once. The session is replaced: not a sign-in.
    expect(t.take().map((entry) => entry.action)).toEqual([
      'auth.user_created',
      'auth.login_succeeded',
      'auth.mfa_enabled',
    ]);

    const headers = withCookies(ada.headers, enabled.headers);
    const codes = await t.call<{ backupCodes: string[] }>('generateBackupCodes', {
      body: { password: PASSWORD },
      headers,
    });
    await t.call('disableTwoFactor', { body: { password: PASSWORD }, headers });

    const written = t.take();

    expect(written.map((entry) => entry.action)).toEqual([
      'auth.mfa_backup_codes_regenerated',
      'auth.mfa_disabled',
    ]);
    expect(written[1]).toMatchObject({ affectedUser: { id: ada.user.id } });
    expect(JSON.stringify(written)).not.toContain(codes.backupCodes[0]);
  });
});
