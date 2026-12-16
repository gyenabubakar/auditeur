import dns from 'node:dns/promises';
import { syncBuiltinESMExports } from 'node:module';
import { apiKey } from '@better-auth/api-key';
import { passkey } from '@better-auth/passkey';
import { sso } from '@better-auth/sso';
import { phoneNumber, username } from 'better-auth/plugins';
import { describe, expect, it, vi } from 'vitest';
import { HEADERS, ORIGIN, setup, withCookies } from './_test/setup.ts';
import { softPasskey } from './_test/webauthn.ts';
import { betterAuthEvents, loginFailedInput, loginSucceededInput } from './index.ts';

// Only Node lets a test swap `node:dns` under a running module (syncBuiltinESMExports).
const onNode =
  !('Bun' in globalThis) &&
  !('Deno' in globalThis) &&
  globalThis.navigator?.userAgent !== 'Cloudflare-Workers';

function actions(entries: { action: string }[]): string[] {
  return entries.map((entry) => entry.action);
}

describe('the auditeur() plugin: passkeys', () => {
  it('records a passkey added and removed, and a sign-in with it', async () => {
    const t = setup({ plugins: [passkey()] });
    const ada = await t.signUp('Ada');
    const device = await softPasskey(ORIGIN);

    t.take();

    const register = await t.call<{ challenge: string }>('generatePasskeyRegistrationOptions', {
      headers: ada.headers,
      returnHeaders: true,
    });
    const { headers: challengeHeaders, response: options } = register as unknown as {
      headers: Headers;
      response: { challenge: string };
    };
    const added = await t.call<{ id: string }>('verifyPasskeyRegistration', {
      body: { response: device.register(options.challenge), name: "Ada's phone" },
      headers: withCookies(ada.headers, challengeHeaders),
    });

    const written = t.take();

    expect(actions(written)).toEqual(['auth.passkey_added']);
    expect(written[0]).toMatchObject({
      actor: { type: 'user', user: { id: ada.user.id } },
      affectedUser: { id: ada.user.id },
      metadata: { passkeyId: added.id, name: "Ada's phone" },
    });

    await t.call('updatePasskey', {
      body: { id: added.id, name: 'Work laptop' },
      headers: ada.headers,
    });
    // The same name again changes nothing.
    await t.call('updatePasskey', {
      body: { id: added.id, name: 'Work laptop' },
      headers: ada.headers,
    });

    const renamed = t.take();

    expect(renamed).toMatchObject([
      {
        action: 'auth.passkey_renamed',
        actor: { type: 'user', user: { id: ada.user.id } },
        affectedUser: { id: ada.user.id },
        changes: {
          fields: ['name'],
          before: { name: "Ada's phone" },
          after: { name: 'Work laptop' },
        },
        metadata: { passkeyId: added.id },
      },
    ]);

    const start = (await t.call('generatePasskeyAuthenticationOptions', {
      headers: new Headers(HEADERS),
      returnHeaders: true,
    })) as { headers: Headers; response: { challenge: string } };

    await t.call('verifyPasskeyAuthentication', {
      body: { response: await device.authenticate(start.response.challenge) },
      headers: withCookies(new Headers(HEADERS), start.headers),
    });

    expect(t.take()).toMatchObject([
      {
        action: 'auth.login_succeeded',
        affectedUser: { id: ada.user.id },
        metadata: { method: 'passkey' },
      },
    ]);

    await t.call('deletePasskey', { body: { id: added.id }, headers: ada.headers });

    expect(t.take()).toMatchObject([
      {
        action: 'auth.passkey_removed',
        affectedUser: { id: ada.user.id },
        metadata: { passkeyId: added.id, name: 'Work laptop' },
      },
    ]);
  });
});

describe('the auditeur() plugin: API keys', () => {
  it('records a key created, changed, given new scopes and revoked, never the key itself', async () => {
    const t = setup({ plugins: [apiKey()] });
    const ada = await t.signUp('Ada');

    t.take();

    const key = await t.call<{ id: string; key: string }>('createApiKey', {
      body: { name: 'CI' },
      headers: ada.headers,
    });

    await t.call('updateApiKey', {
      body: { keyId: key.id, name: 'Deploys', enabled: false },
      headers: ada.headers,
    });
    // Permissions are server-only in better-auth: the app sets them for the user.
    await t.call('updateApiKey', {
      body: { keyId: key.id, userId: ada.user.id, permissions: { project: ['read', 'write'] } },
    });
    await t.call('deleteApiKey', { body: { keyId: key.id }, headers: ada.headers });

    const written = t.take();

    expect(actions(written)).toEqual([
      'api_key.created',
      'api_key.updated',
      'api_key.scopes_updated',
      'api_key.revoked',
    ]);
    expect(written[0]).toMatchObject({
      actor: { type: 'user', user: { id: ada.user.id } },
      affectedUser: { id: ada.user.id },
      target: { type: 'api_key', id: key.id, name: 'CI' },
      changes: { after: { name: 'CI', scopes: [], expiresAt: null } },
    });
    expect(written[1]).toMatchObject({
      target: { name: 'Deploys' },
      changes: {
        fields: ['enabled', 'name'],
        before: { name: 'CI', enabled: true },
        after: { name: 'Deploys', enabled: false },
      },
    });
    // No session: the app acted for Ada, so she is the actor.
    expect(written[2]).toMatchObject({
      actor: { type: 'user', user: { id: ada.user.id } },
      changes: { before: { scopes: [] }, after: { scopes: ['project:read', 'project:write'] } },
    });
    expect(written[3]).toMatchObject({ target: { id: key.id, name: 'Deploys' } });
    expect(JSON.stringify(written)).not.toContain(key.key);
  });

  it('records each expired key better-auth removes, and a deleted one only as revoked', async () => {
    const t = setup({ plugins: [apiKey()] });
    const ada = await t.signUp('Ada');

    function create(name: string) {
      return t.call<{ id: string; key: string }>('createApiKey', {
        body: { name, expiresIn: 60 * 60 * 24 },
        headers: ada.headers,
      });
    }

    const checked = await create('Checked');
    const swept = await create('Swept');
    const deleted = await create('Deleted');
    const kept = await t.call<{ id: string }>('createApiKey', {
      body: { name: 'Kept' },
      headers: ada.headers,
    });

    t.take();
    vi.useFakeTimers({ toFake: ['Date'] });

    try {
      vi.setSystemTime(Date.now() + 2 * 24 * 60 * 60 * 1000);

      // Checking an expired key removes it.
      await t.call('verifyApiKey', { body: { key: checked.key } });
      // A person deletes an expired key: only their revocation is logged. The endpoint also
      // starts a sweep it does not wait for, and the explicit sweep below races with it.
      await t.call('deleteApiKey', { body: { keyId: deleted.id }, headers: ada.headers });
      await t.call('deleteAllExpiredApiKeys', {});
    } finally {
      vi.useRealTimers();
    }

    await vi.waitFor(() => expect(t.written).toHaveLength(3));

    const written = t.take();

    expect(written[0]).toMatchObject({
      action: 'api_key.expired',
      actor: { type: 'system', name: 'better-auth' },
      affectedUser: { id: ada.user.id },
      target: { type: 'api_key', id: checked.id, name: 'Checked' },
    });
    expect(written).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          action: 'api_key.revoked',
          target: expect.objectContaining({ id: deleted.id }),
        }),
        expect.objectContaining({
          action: 'api_key.expired',
          target: expect.objectContaining({ id: swept.id }),
        }),
      ]),
    );
    expect(JSON.stringify(written)).not.toContain(kept.id);
  });
});

describe('the auditeur() plugin: SSO', () => {
  it('records a provider added and removed', async () => {
    const t = setup({
      plugins: [sso()],
      options: { trustedOrigins: ['https://idp.acme.example'] },
    });
    const ada = await t.signUp('Ada');

    t.take();
    await t.call('registerSSOProvider', {
      body: {
        providerId: 'acme-okta',
        issuer: 'https://idp.acme.example',
        domain: 'acme.example',
        oidcConfig: {
          clientId: 'client',
          clientSecret: 'secret',
          skipDiscovery: true,
          authorizationEndpoint: 'https://idp.acme.example/authorize',
          tokenEndpoint: 'https://idp.acme.example/token',
          jwksEndpoint: 'https://idp.acme.example/jwks',
        },
      },
      headers: ada.headers,
    });
    await t.call('deleteSSOProvider', { body: { providerId: 'acme-okta' }, headers: ada.headers });

    expect(t.take()).toMatchObject([
      {
        action: 'auth.sso_enabled',
        target: { type: 'sso_connection', id: 'acme-okta' },
        metadata: { protocol: 'oidc', domains: ['acme.example'] },
      },
      { action: 'auth.sso_disabled', target: { id: 'acme-okta' } },
    ]);
  });

  const oidcConfig = {
    clientId: 'client',
    clientSecret: 'first-secret',
    skipDiscovery: true,
    authorizationEndpoint: 'https://idp.acme.example/authorize',
    tokenEndpoint: 'https://idp.acme.example/token',
    jwksEndpoint: 'https://idp.acme.example/jwks',
  };

  async function withProvider(domain: string) {
    const t = setup({
      plugins: [sso({ domainVerification: { enabled: true } })],
      options: { trustedOrigins: ['https://idp.acme.example'] },
    });
    const ada = await t.signUp('Ada');

    await t.call('registerSSOProvider', {
      body: { providerId: 'acme-okta', issuer: 'https://idp.acme.example', domain, oidcConfig },
      headers: ada.headers,
    });
    t.take();

    return { t, ada };
  }

  it('records a provider changed, never its secrets', async () => {
    const { t, ada } = await withProvider('acme.example');

    await t.call('updateSSOProvider', {
      body: {
        providerId: 'acme-okta',
        domain: 'acme.example,acme.dev',
        oidcConfig: { clientSecret: 'second-secret' },
      },
      headers: ada.headers,
    });

    const written = t.take();

    expect(written).toMatchObject([
      {
        action: 'auth.sso_updated',
        target: { type: 'sso_connection', id: 'acme-okta' },
        changes: {
          fields: ['domains'],
          before: { domains: ['acme.example'] },
          after: { domains: ['acme.example', 'acme.dev'] },
        },
        metadata: { configChanged: true },
      },
    ]);
    expect(JSON.stringify(written)).not.toContain('secret');
  });

  // Written as a URL: better-auth 1.5.0 verifies only that form; later versions take both.
  it.runIf(onNode)('records a domain verified', async () => {
    const { t, ada } = await withProvider('https://acme.dev');
    const { domainVerificationToken } = await t.call<{ domainVerificationToken: string }>(
      'requestDomainVerification',
      { body: { providerId: 'acme-okta' }, headers: ada.headers },
    );
    const resolveTxt = vi
      .spyOn(dns, 'resolveTxt')
      .mockResolvedValue([[`_better-auth-token-acme-okta=${domainVerificationToken}`]]);

    syncBuiltinESMExports();

    try {
      await t.call('verifyDomain', { body: { providerId: 'acme-okta' }, headers: ada.headers });
    } finally {
      resolveTxt.mockRestore();
      syncBuiltinESMExports();
    }

    expect(t.take()).toMatchObject([
      {
        action: 'auth.sso_domain_verified',
        target: { id: 'acme-okta' },
        metadata: { domains: ['https://acme.dev'] },
      },
    ]);
  });

  it('names an SSO callback a sign-in with the method sso, and reads its refusals', () => {
    const session = {
      session: {},
      user: { id: 'usr_ada', email: 'ada@acme.example', name: 'Ada' },
    };

    expect(
      loginSucceededInput({ path: '/sso/callback/:providerId', context: { newSession: session } })
        ?.metadata,
    ).toEqual({ method: 'sso' });

    for (const path of ['/sso/callback', '/sso/saml2/sp/acs/:providerId']) {
      const failed = loginFailedInput({
        path,
        context: {
          returned: {
            statusCode: 302,
            headers: new Headers({ location: `${ORIGIN}/login?error=invalid_saml_response` }),
          },
        },
      });

      expect(failed?.metadata.reason).toBe('invalid_saml_response');
    }
  });
});

describe('the auditeur() plugin: usernames and phone numbers', () => {
  it('records a new username, but not one set at sign-up', async () => {
    const t = setup({ plugins: [username()] });
    const signedUp = await t.auth.api.signUpEmail({
      body: { email: 'ada@example.com', password: 'correct-horse-1', name: 'Ada', username: 'ada' },
      headers: new Headers(HEADERS),
      returnHeaders: true,
    } as never);
    const headers = withCookies(new Headers(HEADERS), (signedUp as { headers: Headers }).headers);

    t.take();
    await t.auth.api.updateUser({ body: { username: 'ada_m' } as never, headers });
    await t.auth.api.updateUser({ body: { name: 'Ada M' }, headers });

    expect(t.take()).toMatchObject([
      {
        action: 'auth.username_changed',
        actor: { type: 'user' },
        changes: { before: { username: 'ada' }, after: { username: 'ada_m' } },
      },
    ]);
  });

  it('records a new phone number, and sign-ins with a code', async () => {
    const codes: string[] = [];
    const t = setup({
      plugins: [phoneNumber({ sendOTP: ({ code }) => void codes.push(code) })],
    });
    const ada = await t.signUp('Ada');

    async function verify(number: string, headers?: Headers, code?: string) {
      await t.call('sendPhoneNumberOTP', { body: { phoneNumber: number } });

      return t.call('verifyPhoneNumber', {
        body: {
          phoneNumber: number,
          code: code ?? codes.at(-1)!,
          ...(headers === undefined ? {} : { updatePhoneNumber: true }),
        },
        headers: headers ?? new Headers(HEADERS),
      });
    }

    t.take();
    await verify('+15550100', ada.headers);
    await verify('+15550199', ada.headers);

    expect(t.take()).toMatchObject([
      {
        action: 'auth.phone_number_changed',
        affectedUser: { id: ada.user.id },
        changes: { before: null, after: { phoneNumber: '+15550100' } },
      },
      {
        action: 'auth.phone_number_changed',
        changes: { before: { phoneNumber: '+15550100' }, after: { phoneNumber: '+15550199' } },
      },
    ]);

    await verify('+15550199');
    await verify('+15550199', undefined, '000000').catch(() => undefined);

    expect(t.take()).toMatchObject([
      {
        action: 'auth.login_succeeded',
        affectedUser: { id: ada.user.id },
        metadata: { method: 'phone_otp' },
      },
      {
        action: 'auth.login_failed',
        actor: { type: 'anonymous' },
        metadata: { identifier: '+15550199' },
      },
    ]);
  });
});

describe('betterAuthEvents()', () => {
  it('adds the events of the passkey, API key, SSO, username and phone number plugins', () => {
    const extra = Object.values(
      betterAuthEvents([
        { id: 'passkey' },
        { id: 'api-key' },
        { id: 'sso' },
        { id: 'username' },
        { id: 'phone-number' },
      ]),
    )
      .map((event) => event.action)
      .slice(Object.keys(betterAuthEvents()).length);

    expect(extra).toEqual([
      'auth.passkey_added',
      'auth.passkey_renamed',
      'auth.passkey_removed',
      'api_key.created',
      'api_key.updated',
      'api_key.scopes_updated',
      'api_key.revoked',
      'api_key.expired',
      'auth.sso_enabled',
      'auth.sso_updated',
      'auth.sso_domain_verified',
      'auth.sso_disabled',
      'auth.username_changed',
      'auth.phone_number_changed',
    ]);
  });
});
