import { betterAuth } from 'better-auth';
import { createAuthMiddleware } from 'better-auth/api';
import { genericOAuth, multiSession, twoFactor } from 'better-auth/plugins';
import { sveltekitCookies } from 'better-auth/svelte-kit';
import { describe, expect, it } from 'vitest';
import type { BetterAuthPlugin } from 'better-auth';
import { createInstance } from '~/auditeur.ts';
import { AuditConfigError } from '~/errors.ts';
import { memoryAdapter } from '~/memory/adapter.ts';
import { TEST_KEK } from '~/testing/index.ts';
import { cookiesOf, HEADERS, ORIGIN, setup, withCookies } from './_test/setup.ts';
import {
  auditeur,
  betterAuthEvents,
  fromBetterAuthSession,
  loginFailedInput,
  loginSucceededInput,
  passwordChangedInput,
  UNKNOWN_IDENTIFIER,
} from './index.ts';
import type { BetterAuthHookContext } from './index.ts';

const ORIGIN_SEEN = { ip: '203.0.113.9', userAgent: 'Firefox/140', country: null };

function actions(entries: { action: string }[]): string[] {
  return entries.map((entry) => entry.action);
}

describe('better-auth helpers, called from better-auth hooks', () => {
  it('returns null where there is nothing to record', async () => {
    const contexts: BetterAuthHookContext[] = [];
    const spy = {
      id: 'spy',
      hooks: {
        after: [
          {
            matcher: () => true,
            handler: createAuthMiddleware(async (ctx) => {
              contexts.push(ctx);
            }),
          },
        ],
      },
    } satisfies BetterAuthPlugin;
    const { auth } = setup({ plugins: [spy] });

    await auth.api
      .signInEmail({ body: { email: 'nobody@example.com', password: 'x1234567' } })
      .catch(() => undefined);
    await auth.api.getSession({ headers: new Headers() });

    const [failedSignIn, getSession] = contexts;

    // No headers on a server-side call: no origin to read.
    expect(loginFailedInput(failedSignIn!)).toEqual({
      actor: { type: 'anonymous' },
      origin: { ip: null, userAgent: null },
      metadata: { identifier: 'nobody@example.com', reason: 'invalid_credentials' },
    });
    expect(fromBetterAuthSession(failedSignIn!)).toBeNull();
    expect(loginSucceededInput(failedSignIn!)).toBeNull();
    expect(passwordChangedInput(failedSignIn!)).toBeNull();

    expect(loginFailedInput(getSession!)).toBeNull();
    expect(fromBetterAuthSession(getSession!)).toBeNull();
  });

  it('writes a placeholder identifier and better-auth error codes in lower case', () => {
    const failed = loginFailedInput({
      path: '/sign-in/social',
      body: { provider: 'github' },
      context: {
        returned: { statusCode: 404, status: 'NOT_FOUND', body: { code: 'PROVIDER_NOT_FOUND' } },
      },
    });

    expect(failed?.metadata).toEqual({
      identifier: UNKNOWN_IDENTIFIER,
      reason: 'provider_not_found',
    });
  });

  it('reads a refused OAuth sign-in from the redirect, and ignores a redirect that worked', () => {
    function callback(location: string) {
      return loginFailedInput({
        path: '/callback/:id',
        context: {
          returned: {
            statusCode: 302,
            status: 'FOUND',
            headers: new Headers({ location }),
          },
        },
      });
    }

    expect(callback(`${ORIGIN}/login?error=ACCESS_DENIED`)?.metadata.reason).toBe('access_denied');
    expect(callback(`${ORIGIN}/dashboard`)).toBeNull();
  });

  it('keeps a session IP only when this request created the session', () => {
    const session = {
      session: { ipAddress: '198.51.100.7' },
      user: { id: 'usr_1', email: 'a@b.co', name: 'A' },
    };

    expect(fromBetterAuthSession({ context: { newSession: session } })?.origin.ip).toBe(
      '198.51.100.7',
    );
    expect(fromBetterAuthSession({ context: { session } })?.origin.ip).toBeNull();
    expect(fromBetterAuthSession({ context: { session } }, { ip: '192.0.2.1' })?.origin.ip).toBe(
      '192.0.2.1',
    );
  });
});

describe('the auditeur() plugin: accounts and sign-ins', () => {
  it('records sign-up, a failed sign-in, a password change and a sign-out', async () => {
    const t = setup();
    const ada = await t.signUp('Ada');

    // Through the HTTP handler, as a browser would send it.
    const response = await t.auth.handler(
      new Request(`${ORIGIN}/api/auth/sign-in/email`, {
        method: 'POST',
        headers: { ...HEADERS, 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'ADA@example.com', password: 'wrong-password' }),
      }),
    );

    expect(response.status).toBe(401);

    await t.auth.api.changePassword({
      body: { currentPassword: 'correct-horse-1', newPassword: 'correct-horse-2' },
      headers: ada.headers,
    });
    await t.auth.api.signOut({ headers: ada.headers });

    const user = ada.user;

    expect(actions(t.written)).toEqual([
      'auth.user_created',
      'auth.login_succeeded',
      'auth.login_failed',
      'auth.password_changed',
      'auth.logout',
    ]);
    expect(t.written[0]).toMatchObject({
      actor: { type: 'user', user },
      affectedUser: user,
      metadata: { method: 'password' },
    });
    expect(t.written[1]).toMatchObject({
      actor: { type: 'user', user },
      origin: ORIGIN_SEEN,
      metadata: { method: 'password' },
    });
    // The plugin finds whose account the email is: the identifier is encrypted under their key.
    expect(t.written[2]).toMatchObject({
      actor: { type: 'anonymous' },
      affectedUser: user,
      origin: ORIGIN_SEEN,
      metadata: { identifier: 'ADA@example.com', reason: 'invalid_credentials' },
    });
    expect(JSON.stringify(t.written)).not.toContain('wrong-password');
    expect(t.written[3]).toMatchObject({
      actor: { type: 'user', user },
      affectedUser: user,
      origin: ORIGIN_SEEN,
      metadata: { reset: false },
    });
    expect(t.written[4]).toMatchObject({ actor: { type: 'user', user }, origin: ORIGIN_SEEN });
  });

  it('records a reset by email link, and the sessions it ends', async () => {
    let link = '';
    const t = setup({
      options: {
        emailAndPassword: {
          enabled: true,
          revokeSessionsOnPasswordReset: true,
          sendResetPassword: async (data) => {
            link = data.url;
          },
        },
      },
    });
    const ada = await t.signUp('Ada');

    t.take();
    await t.auth.api.requestPasswordReset({ body: { email: ada.user.email } });

    const token = new URL(link).pathname.split('/').at(-1)!;

    await t.auth.api.resetPassword({
      body: { newPassword: 'correct-horse-9', token },
      headers: new Headers(HEADERS),
    });

    const written = t.take();

    expect(actions(written)).toEqual(['auth.password_changed', 'auth.sessions_revoked']);
    expect(written[0]).toMatchObject({
      actor: { type: 'user', user: ada.user },
      affectedUser: ada.user,
      metadata: { reset: true },
    });
    expect(written[1]).toMatchObject({ metadata: { reason: 'password_reset' } });

    // A user with no password yet: better-auth adds one on reset. Still one entry.
    const context = await t.auth.$context;
    const grace = await context.internalAdapter.createUser(
      { email: 'grace@example.com', name: 'Grace', emailVerified: true },
      { method: 'magic-link' },
    );

    t.take();
    await t.auth.api.requestPasswordReset({ body: { email: grace.email } });
    await t.auth.api.resetPassword({
      body: { newPassword: 'correct-horse-9', token: new URL(link).pathname.split('/').at(-1)! },
      headers: new Headers(HEADERS),
    });

    expect(t.take().map((entry) => [entry.action, entry.metadata])).toEqual([
      ['auth.password_changed', { reset: true }],
      ['auth.sessions_revoked', { reason: 'password_reset' }],
    ]);
  });

  it('records sessions ended, but not a token that belongs to someone else', async () => {
    const t = setup();
    const ada = await t.signUp('Ada');
    const bob = await t.signUp('Bob');
    const bobSession = await t.auth.api.getSession({ headers: bob.headers });

    t.take();
    // better-auth answers success here, and removes nothing.
    await t.auth.api.revokeSession({
      body: { token: bobSession!.session.token },
      headers: ada.headers,
    });

    expect(t.take()).toEqual([]);

    const other = await t.auth.api.signInEmail({
      body: { email: ada.user.email, password: 'correct-horse-1' },
      returnHeaders: true,
    });
    const otherToken = other.response.token;

    t.take();
    await t.auth.api.revokeSession({ body: { token: otherToken }, headers: ada.headers });
    await t.auth.api.revokeOtherSessions({ headers: ada.headers });
    await t.auth.api.changePassword({
      body: {
        currentPassword: 'correct-horse-1',
        newPassword: 'correct-horse-2',
        revokeOtherSessions: true,
      },
      headers: ada.headers,
    });

    expect(t.take().map((entry) => [entry.action, entry.metadata])).toEqual([
      ['auth.sessions_revoked', { count: 1, reason: 'user' }],
      ['auth.sessions_revoked', { reason: 'user' }],
      ['auth.password_changed', { reset: false }],
      ['auth.sessions_revoked', { reason: 'password_changed' }],
    ]);
  });

  it('records an email change, with the old and the new address', async () => {
    let link = '';
    const t = setup({
      options: {
        user: { changeEmail: { enabled: true, updateEmailWithoutVerification: true } },
        emailVerification: {
          sendVerificationEmail: async (data) => {
            link = data.url;
          },
        },
      },
    });
    const ada = await t.signUp('Ada');

    t.take();
    // Unverified: better-auth changes it at once.
    await t.auth.api.changeEmail({ body: { newEmail: 'ada@new.example' }, headers: ada.headers });

    const written = t.take();

    expect(actions(written)).toEqual(['auth.email_changed']);
    expect(written[0]).toMatchObject({
      actor: { type: 'user', user: { id: ada.user.id } },
      affectedUser: { id: ada.user.id, email: 'ada@new.example' },
      changes: { before: { email: 'ada@example.com' }, after: { email: 'ada@new.example' } },
    });

    // Verified: the change waits for the link, which may be opened with no session.
    const context = await t.auth.$context;

    await context.internalAdapter.updateUser(ada.user.id, { emailVerified: true });
    await t.auth.api.changeEmail({ body: { newEmail: 'ada@third.example' }, headers: ada.headers });

    expect(t.take()).toEqual([]);

    const token = new URL(link).searchParams.get('token')!;

    await t.auth.handler(
      new Request(`${ORIGIN}/api/auth/verify-email?token=${token}`, { headers: HEADERS }),
    );

    // Before 1.7, better-auth also signs the person in with the link: that is a sign-in.
    const linked = t.take().filter((entry) => entry.action !== 'auth.login_succeeded');

    expect(actions(linked)).toEqual(['auth.email_changed']);
    expect(linked[0]).toMatchObject({
      actor: { type: 'user', user: { id: ada.user.id } },
      changes: { before: { email: 'ada@new.example' }, after: { email: 'ada@third.example' } },
    });
  });

  it('records an account deleted by its owner', async () => {
    const t = setup({ options: { user: { deleteUser: { enabled: true } } } });
    const ada = await t.signUp('Ada');

    t.take();
    await t.auth.api.deleteUser({ body: { password: 'correct-horse-1' }, headers: ada.headers });

    const written = t.take();

    expect(actions(written)).toEqual(['auth.user_deleted']);
    expect(written[0]).toMatchObject({
      actor: { type: 'user', user: { id: ada.user.id } },
      affectedUser: { id: ada.user.id },
    });
  });

  it('records OAuth: a sign-up, a refused sign-in, a link and an unlink', async () => {
    const profile = {
      id: 'acme-1',
      email: 'grace@example.com',
      name: 'Grace',
      emailVerified: true,
    };

    const acme = genericOAuth({
      config: [
        {
          providerId: 'acme',
          clientId: 'client',
          clientSecret: 'secret',
          authorizationUrl: 'https://acme.example/authorize',
          tokenUrl: 'https://acme.example/token',
          getToken: async () => ({ accessToken: 'access', tokenType: 'Bearer' }),
          getUserInfo: async () => profile,
        },
      ],
    });
    const t = setup({ plugins: [acme] });
    // Before better-auth 1.7, generic OAuth had its own endpoints and callback.
    const legacy = 'signInWithOAuth2' in t.auth.api;

    async function oauth(
      start: Promise<{ headers: Headers; response: { url?: string | undefined } }>,
      query: string,
      headers = new Headers(HEADERS),
    ) {
      const started = await start;
      const state = new URL(started.response.url!).searchParams.get('state')!;
      const callback = legacy ? 'oauth2/callback/acme' : 'callback/acme';

      return t.auth.handler(
        new Request(`${ORIGIN}/api/auth/${callback}?state=${state}&${query}`, {
          headers: withCookies(headers, started.headers),
        }),
      );
    }

    /** Starts a sign-in, or a link to the signed-in account. */
    function begin(link: boolean, headers = new Headers(HEADERS)) {
      const input = { headers, returnHeaders: true };

      if (legacy) {
        const name = link ? 'oAuth2LinkAccount' : 'signInWithOAuth2';

        return t.call<never>(name, { ...input, body: { providerId: 'acme', callbackURL: '/' } });
      }

      const name = link ? 'linkSocialAccount' : 'signInSocial';

      return t.call<never>(name, { ...input, body: { provider: 'acme', callbackURL: '/' } });
    }

    function signIn() {
      return begin(false);
    }

    const grace = await oauth(signIn(), 'code=ok');

    expect(actions(t.take())).toEqual(['auth.user_created', 'auth.login_succeeded']);

    // Server-only in better-auth: the app calls it for a signed-in user with no password yet.
    await t.call('setPassword', {
      body: { newPassword: 'correct-horse-1' },
      headers: withCookies(new Headers(HEADERS), grace.headers),
    });
    expect(t.take()).toMatchObject([
      {
        action: 'auth.password_changed',
        affectedUser: { name: 'Grace' },
        metadata: { reset: false },
      },
    ]);

    await oauth(signIn(), 'error=access_denied');

    const refused = t.take();

    expect(actions(refused)).toEqual(['auth.login_failed']);
    expect(refused[0]).toMatchObject({
      metadata: { identifier: UNKNOWN_IDENTIFIER, reason: 'access_denied' },
    });

    // Ada links the same provider account email to her own account.
    const ada = await t.signUp('Ada', profile.email.replace('grace', 'ada'));

    profile.id = 'acme-2';
    profile.email = ada.user.email;
    t.take();
    await oauth(begin(true, ada.headers), 'code=ok', ada.headers);

    const linked = t.take();

    expect(actions(linked)).toEqual(['auth.account_linked']);
    expect(linked[0]).toMatchObject({
      affectedUser: { id: ada.user.id },
      metadata: { provider: 'acme' },
    });

    const accounts = await t.auth.api.listUserAccounts({ headers: ada.headers });
    const linkedId = accounts.find((account) => account.providerId === 'acme')!.id;

    await t.auth.api.unlinkAccount({
      body: (legacy ? { providerId: 'acme' } : { accountId: linkedId }) as never,
      headers: ada.headers,
    });
    expect(t.take()).toMatchObject([
      { action: 'auth.account_unlinked', metadata: { provider: 'acme' } },
    ]);
  });

  it('does not count switching between signed-in accounts as a sign-in', async () => {
    const t = setup({ plugins: [multiSession()] });
    const ada = await t.signUp('Ada');
    const bob = await t.auth.api.signUpEmail({
      body: { email: 'bob@example.com', password: 'correct-horse-1', name: 'Bob' },
      headers: ada.headers,
      returnHeaders: true,
    });
    const both = withCookies(ada.headers, bob.headers);
    const sessions = await t.call<{ session: { token: string }; user: { id: string } }[]>(
      'listDeviceSessions',
      { headers: both },
    );

    const adaToken = sessions.find((entry) => entry.user.id === ada.user.id)!.session.token;

    t.take();
    await t.call('setActiveSession', { body: { sessionToken: adaToken }, headers: both });

    expect(t.take()).toEqual([]);
  });

  it('asks for the tenant with the user, and leaves an unknown identifier without one', async () => {
    const t = setup();

    await t.auth.api
      .signInEmail({ body: { email: 'Nobody@Example.com', password: 'x1234567' } })
      .catch(() => undefined);
    await t.signUp('Ada');

    expect(t.written.map((entry) => [entry.action, entry.affectedUser?.id ?? null])).toEqual([
      ['auth.login_failed', null],
      ['auth.user_created', expect.any(String)],
      ['auth.login_succeeded', expect.any(String)],
    ]);
    expect(t.tenants.map((request) => request.user?.email ?? null)).toEqual([
      null,
      'ada@example.com',
      'ada@example.com',
    ]);
    expect(t.tenants[0]!.ctx?.path).toBe('/sign-in/email');
    expect(t.tenants.every((request) => request.organizationId === null)).toBe(true);
  });
});

describe('the auditeur() plugin: starting', () => {
  it('lists the events for the plugins in use', () => {
    const base = Object.values(betterAuthEvents()).map((event) => event.action);
    const all = Object.values(
      betterAuthEvents([
        { id: 'two-factor' },
        { id: 'admin' },
        {
          id: 'organization',
          options: { teams: { enabled: true }, dynamicAccessControl: { enabled: true } },
        },
      ]),
    ).map((event) => event.action);

    expect(base).toHaveLength(10);
    expect(base).toContain('auth.login_succeeded');
    expect(base).not.toContain('auth.mfa_enabled');
    expect(all).toHaveLength(37);
    expect(new Set(all).size).toBe(37);

    expect(Object.keys(betterAuthEvents([{ id: 'organization' }]))).toHaveLength(20);
  });

  it('refuses to start when the Auditeur instance lacks an event it writes', async () => {
    const t = setup({ plugins: [twoFactor()], events: betterAuthEvents() });

    await expect(t.auth.$context).rejects.toThrow(AuditConfigError);
    await expect(t.auth.$context).rejects.toThrow(/auth\.mfa_enabled.*betterAuthEvents\(plugins\)/);
  });

  it('refuses to start when audit is a copy of an instance, not the instance', async () => {
    const database = memoryAdapter();
    const instance = createInstance(
      { database, events: betterAuthEvents(), keys: { kek: TEST_KEK } },
      true,
    );
    const auth = betterAuth({
      secret: 'a-test-secret-that-is-long-enough-1234',
      baseURL: ORIGIN,
      plugins: [
        auditeur({
          audit: { ...instance },
          tenantId: 'tenant_acme',
          transaction: (write) => database.transaction(write),
        }),
      ],
    });

    await expect(auth.$context).rejects.toThrow(/Pass an Auditeur instance/);
  });

  it('refuses to start when a plugin that can change the session comes after it', async () => {
    const t = setup({
      events: betterAuthEvents([{ id: 'two-factor' }]),
      order: (plugin) => [plugin, twoFactor({ skipVerificationOnEnable: true })],
    });

    await expect(t.auth.$context).rejects.toThrow(AuditConfigError);
    await expect(t.auth.$context).rejects.toThrow(/after two-factor/);
  });

  it('lets a cookie plugin come last, as better-auth asks', async () => {
    const t = setup({
      events: betterAuthEvents([{ id: 'two-factor' }]),
      order: (plugin) => [
        twoFactor({ skipVerificationOnEnable: true }),
        plugin,
        sveltekitCookies(() => undefined as never),
      ],
    });

    await expect(t.auth.$context).resolves.toBeDefined();
  });

  it('keeps the cookies helper honest', () => {
    expect(
      cookiesOf(
        new Headers([
          ['set-cookie', 'a=1; Path=/'],
          ['set-cookie', 'b=; Max-Age=0'],
        ]),
      ),
    ).toBe('a=1');
  });
});
