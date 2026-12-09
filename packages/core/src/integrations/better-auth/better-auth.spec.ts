import { betterAuth } from 'better-auth';
import { memoryAdapter as betterAuthMemory } from 'better-auth/adapters/memory';
import { createAuthMiddleware } from 'better-auth/api';
import { twoFactor } from 'better-auth/plugins';
import { sveltekitCookies } from 'better-auth/svelte-kit';
import { describe, expect, it } from 'vitest';
import type { BetterAuthPlugin } from 'better-auth';
import { createInstance } from '~/auditeur.ts';
import { AuditConfigError } from '~/errors.ts';
import { memoryAdapter } from '~/memory/adapter.ts';
import { TEST_KEK } from '~/testing/index.ts';
import type { AuditEntry } from '~/types.ts';
import {
  auditeur,
  BETTER_AUTH_EVENTS,
  fromBetterAuthSession,
  loginFailedInput,
  loginSucceededInput,
  passwordChangedInput,
  UNKNOWN_IDENTIFIER,
} from './index.ts';
import type { BetterAuthHookContext, TenantRequest } from './index.ts';

const TENANT = 'tenant_acme';
const ORIGIN = 'http://localhost:3000';
const HEADERS = { 'user-agent': 'Firefox/140', 'x-forwarded-for': '203.0.113.9', origin: ORIGIN };

/** The `auditeur()` plugin writing to a memory instance, after `twoFactor`, as the docs show. */
function setup(extra: { tenants?: TenantRequest[]; plugins?: BetterAuthPlugin[] } = {}) {
  const database = memoryAdapter();
  const instance = createInstance(
    { database, events: [...BETTER_AUTH_EVENTS], keys: { kek: TEST_KEK } },
    true,
  );
  const written: AuditEntry[] = [];
  const contexts: BetterAuthHookContext[] = [];
  const tenants = extra.tenants;
  // Keeps every entry the plugin writes, as `log()` returns it.
  const audit = {
    ...instance,
    log: (async (event, input) => {
      const entry = await instance.log(event, input);

      written.push(entry);

      return entry;
    }) as typeof instance.log,
  };

  // Listed before the plugin, so it does not change the order the plugin checks.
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

  const auth = betterAuth({
    database: betterAuthMemory({
      user: [],
      session: [],
      account: [],
      verification: [],
      twoFactor: [],
    }),
    secret: 'a-test-secret-that-is-long-enough-1234',
    baseURL: ORIGIN,
    emailAndPassword: { enabled: true },
    plugins: extra.plugins ?? [
      twoFactor({ skipVerificationOnEnable: true }),
      spy,
      auditeur({
        audit,
        tenantId:
          tenants === undefined
            ? TENANT
            : (request) => {
                tenants.push(request);

                return TENANT;
              },
        transaction: (write) => database.transaction(write),
      }),
    ],
  });

  return { auth, written, contexts };
}

function cookiesOf(headers: Headers): string {
  return headers
    .getSetCookie()
    .map((cookie) => cookie.split(';')[0]!)
    .join('; ');
}

/** RFC 6238 with better-auth's defaults: SHA-1, 6 digits, 30 seconds. */
async function totp(uri: string): Promise<string> {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const bits = [...new URL(uri).searchParams.get('secret')!]
    .map((char) => alphabet.indexOf(char).toString(2).padStart(5, '0'))
    .join('');
  const secret = new Uint8Array(bits.match(/.{8}/g)!.map((byte) => parseInt(byte, 2)));
  const counter = new DataView(new ArrayBuffer(8));

  counter.setBigUint64(0, BigInt(Math.floor(Date.now() / 30_000)));

  const key = await crypto.subtle.importKey('raw', secret, { name: 'HMAC', hash: 'SHA-1' }, false, [
    'sign',
  ]);
  const hash = new DataView(await crypto.subtle.sign('HMAC', key, counter));
  const offset = hash.getUint8(hash.byteLength - 1) & 15;

  return String((hash.getUint32(offset) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

describe('better-auth helpers, called from better-auth hooks', () => {
  it('records sign-up, a failed sign-in, a password change and a sign-out', async () => {
    const { auth, written } = setup();
    const signUp = await auth.api.signUpEmail({
      body: { email: 'ada@example.com', password: 'correct-horse-1', name: 'Ada' },
      headers: new Headers(HEADERS),
      returnHeaders: true,
    });
    const signedIn = new Headers({ ...HEADERS, cookie: cookiesOf(signUp.headers) });

    // Through the HTTP handler, as a browser would send it.
    const response = await auth.handler(
      new Request(`${ORIGIN}/api/auth/sign-in/email`, {
        method: 'POST',
        headers: { ...HEADERS, 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'ada@example.com', password: 'wrong-password' }),
      }),
    );

    expect(response.status).toBe(401);

    await auth.api.changePassword({
      body: { currentPassword: 'correct-horse-1', newPassword: 'correct-horse-2' },
      headers: signedIn,
    });
    await auth.api.signOut({ headers: signedIn });

    const user = { id: signUp.response.user.id, email: 'ada@example.com', name: 'Ada' };
    const origin = { ip: '203.0.113.9', userAgent: 'Firefox/140', country: null };

    expect(written.map((entry) => entry.action)).toEqual([
      'auth.login_succeeded',
      'auth.login_failed',
      'auth.password_changed',
      'auth.logout',
    ]);

    expect(written[0]).toMatchObject({
      actor: { type: 'user', user },
      origin,
      metadata: { method: 'password' },
    });
    // The plugin finds whose account the email is: the identifier is encrypted under their key.
    expect(written[1]).toMatchObject({
      actor: { type: 'anonymous' },
      affectedUser: user,
      origin,
      metadata: { identifier: 'ada@example.com', reason: 'invalid_credentials' },
    });
    expect(JSON.stringify(written[1])).not.toContain('wrong-password');
    expect(written[2]).toMatchObject({
      actor: { type: 'user', user },
      affectedUser: user,
      origin,
      metadata: { reset: false },
    });
    expect(written[3]).toMatchObject({ actor: { type: 'user', user }, origin });
  });

  it('with two-factor, records one login: when the code is verified', async () => {
    const { auth, written } = setup();
    const signUp = await auth.api.signUpEmail({
      body: { email: 'ada@example.com', password: 'correct-horse-1', name: 'Ada' },
      headers: new Headers(HEADERS),
      returnHeaders: true,
    });
    const signedIn = new Headers({ ...HEADERS, cookie: cookiesOf(signUp.headers) });
    // Replaces the session: not a login.
    const enabled = await auth.api.enableTwoFactor({
      body: { password: 'correct-horse-1' },
      headers: signedIn,
    });
    const challenge = await auth.api.signInEmail({
      body: { email: 'ada@example.com', password: 'correct-horse-1' },
      headers: new Headers(HEADERS),
      returnHeaders: true,
    });

    expect(challenge.response).toMatchObject({ twoFactorRedirect: true });
    expect(written.map((entry) => entry.action)).toEqual(['auth.login_succeeded']);

    await auth.api.verifyTOTP({
      body: { code: await totp('totpURI' in enabled ? enabled.totpURI : '') },
      headers: new Headers({ ...HEADERS, cookie: cookiesOf(challenge.headers) }),
    });

    expect(written.map((entry) => entry.action)).toEqual([
      'auth.login_succeeded',
      'auth.login_succeeded',
    ]);
    expect(written[1]).toMatchObject({
      actor: { type: 'user', user: { id: signUp.response.user.id } },
      origin: { ip: '203.0.113.9', userAgent: 'Firefox/140' },
      metadata: { method: 'password', mfa: true },
    });
  });

  it('returns null where there is nothing to record', async () => {
    const { auth, contexts } = setup();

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

describe('the auditeur() plugin', () => {
  function plugin() {
    const database = memoryAdapter();

    return auditeur({
      audit: createInstance(
        { database, events: [...BETTER_AUTH_EVENTS], keys: { kek: TEST_KEK } },
        true,
      ),
      tenantId: TENANT,
      transaction: (write) => database.transaction(write),
    });
  }

  it('refuses to start when a plugin that can change the session comes after it', async () => {
    const { auth } = setup({
      plugins: [plugin(), twoFactor({ skipVerificationOnEnable: true })],
    });

    await expect(auth.$context).rejects.toThrow(AuditConfigError);
    await expect(auth.$context).rejects.toThrow(/after two-factor/);
  });

  it('lets a cookie plugin come last, as better-auth asks', async () => {
    const { auth } = setup({
      plugins: [
        twoFactor({ skipVerificationOnEnable: true }),
        plugin(),
        sveltekitCookies(() => undefined as never),
      ],
    });

    await expect(auth.$context).resolves.toBeDefined();
  });

  it('asks for the tenant with the user, and leaves an unknown identifier without one', async () => {
    const tenants: TenantRequest[] = [];
    const { auth, written } = setup({ tenants });

    await auth.api
      .signInEmail({ body: { email: 'Nobody@Example.com', password: 'x1234567' } })
      .catch(() => undefined);
    await auth.api.signUpEmail({
      body: { email: 'ada@example.com', password: 'correct-horse-1', name: 'Ada' },
    });

    expect(written.map((entry) => [entry.action, entry.affectedUser])).toEqual([
      ['auth.login_failed', null],
      ['auth.login_succeeded', null],
    ]);
    expect(tenants.map((request) => request.user?.email ?? null)).toEqual([
      null,
      'ada@example.com',
    ]);
    expect(tenants[0]!.ctx.path).toBe('/sign-in/email');
  });
});
