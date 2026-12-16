import {
  AuthSsoDisabled,
  AuthSsoDomainVerified,
  AuthSsoEnabled,
  AuthSsoUpdated,
} from '~/catalog/auth.ts';
import { diff } from '~/diff.ts';
import { bodyOf, findRow, on, requestState, returnedOf, stringOf } from './record.ts';
import type { Ctx, Hook, Row, Write } from './record.ts';

const UPDATE = '/sso/update-provider';
const VERIFY = '/sso/verify-domain';
const DELETE = '/sso/delete-provider';

/**
 * The `sso` plugin (`@better-auth/sso`). A provider of an organization logs to its tenant. A
 * sign-in through SSO is a core sign-in, with the method `sso`.
 */
export function ssoHooks(write: Write): { before: Hook[]; after: Hook[] } {
  function entry(provider: Row, providerId: string) {
    return {
      organizationId: stringOf(provider.organizationId),
      target: { id: providerId, name: providerId },
    };
  }

  return {
    before: [
      on([UPDATE, VERIFY, DELETE], async (ctx) => {
        const row = await providerOf(ctx);

        if (row !== null) requestState(ctx).set('ssoProvider', row);
      }),
    ],
    after: [
      on(['/sso/register'], async (ctx) => {
        const provider = returnedOf<Row>(ctx);
        const providerId = stringOf(provider?.providerId);

        if (provider === null || providerId === null) return;

        const domains = domainsOf(provider);

        await write(ctx, AuthSsoEnabled, {
          ...entry(provider, providerId),
          metadata: {
            protocol: provider.samlConfig ? 'saml' : 'oidc',
            ...(domains.length === 0 ? {} : { domains }),
          },
        });
      }),
      on([UPDATE], async (ctx) => {
        const old = requestState(ctx).get('ssoProvider') as Row | undefined;
        const providerId = stringOf(old?.providerId);
        const provider = returnedOf(ctx) === null ? null : await providerOf(ctx);

        if (old === undefined || providerId === null || provider === null) return;

        const changes = diff(settingsOf(old), settingsOf(provider));
        const configChanged =
          old.oidcConfig !== provider.oidcConfig || old.samlConfig !== provider.samlConfig;

        if (changes.fields.length === 0 && !configChanged) return;

        await write(ctx, AuthSsoUpdated, {
          ...entry(provider, providerId),
          changes,
          metadata: { configChanged },
        });
      }),
      on([VERIFY], async (ctx) => {
        const old = requestState(ctx).get('ssoProvider') as Row | undefined;
        const providerId = stringOf(old?.providerId);

        // The endpoint answers 204 with no body: the row says whether it worked.
        if (old === undefined || providerId === null || old.domainVerified === true) return;

        const provider = await providerOf(ctx);

        if (provider?.domainVerified !== true) return;

        await write(ctx, AuthSsoDomainVerified, {
          ...entry(provider, providerId),
          metadata: { domains: domainsOf(provider) },
        });
      }),
      on([DELETE], async (ctx) => {
        const provider = requestState(ctx).get('ssoProvider') as Row | undefined;
        const providerId = stringOf(provider?.providerId);

        if (returnedOf(ctx)?.success !== true || provider === undefined || providerId === null) {
          return;
        }

        await write(ctx, AuthSsoDisabled, entry(provider, providerId));
      }),
    ],
  };
}

function providerOf(ctx: Ctx): Promise<Row | null> {
  const providerId = stringOf(bodyOf(ctx).providerId);

  return providerId === null ? Promise.resolve(null) : findRow(ctx, 'ssoProvider', { providerId });
}

/** better-auth keeps a provider's domains as one comma-separated string. */
function domainsOf(provider: Row): string[] {
  return (stringOf(provider.domain) ?? '')
    .split(',')
    .map((domain) => domain.trim())
    .filter(Boolean);
}

function settingsOf(provider: Row) {
  return {
    issuer: stringOf(provider.issuer) ?? '',
    domains: domainsOf(provider),
    domainVerified: provider.domainVerified === true,
  };
}
