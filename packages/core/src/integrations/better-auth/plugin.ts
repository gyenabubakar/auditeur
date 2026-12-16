import type { BetterAuthPlugin } from 'better-auth';
import { AuditConfigError } from '~/errors.ts';
import { writerOf } from '~/named-methods.ts';
import type { AuditInstance } from '~/auditeur-types.ts';
import { activityEndpoint } from './activity.ts';
import { adminHooks, adminUpdate } from './admin.ts';
import { apiKeyHooks } from './api-key.ts';
import { coreDatabaseHooks, coreHooks } from './core.ts';
import { betterAuthEvents, groupsOf } from './events.ts';
import { organizationHooks, roleHooks, teamHooks } from './organization.ts';
import { passkeyHooks } from './passkey.ts';
import { writer } from './record.ts';
import { ssoHooks } from './sso.ts';
import { twoFactorHooks, twoFactorUpdate } from './two-factor.ts';
import { phoneNumberHooks, phoneNumberUpdate, usernameUpdate } from './user-fields.ts';
import type { Groups, PluginLike } from './events.ts';
import type { AuditeurPluginOptions, Hook } from './record.ts';

const PLUGIN_ID = 'auditeur';

/**
 * A better-auth plugin that writes what better-auth does to the audit log: sign-ins, sign-outs,
 * accounts and passwords, and, when you use them, the two-factor, admin, organization, passkey,
 * API key, SSO, username and phone number plugins. List it after every plugin that changes the
 * session (such as `twoFactor`), and before a cookie plugin such as `sveltekitCookies`, which
 * better-auth wants last. `GET /auditeur/activity` gives the signed-in person their own entries.
 */
export function auditeur<Tx>(options: AuditeurPluginOptions<Tx>) {
  const write = writer(options);
  const groups: Groups = {
    twoFactor: false,
    admin: false,
    organization: false,
    teams: false,
    roles: false,
    passkey: false,
    apiKey: false,
    sso: false,
    username: false,
    phoneNumber: false,
  };

  const core = coreHooks(write);
  const twoFactor = twoFactorHooks(write);
  const admin = adminHooks(write);
  const organization = organizationHooks(write);
  const teams = teamHooks(write);

  const roles = roleHooks(write);
  const passkey = passkeyHooks(write);
  const apiKey = apiKeyHooks(write);
  const sso = ssoHooks(write);
  const phoneNumber = phoneNumberHooks();

  /** Hooks for one of better-auth's plugins: they run only when the app uses it. */
  function when(group: keyof Groups, hooks: Hook[]): Hook[] {
    return hooks.map((hook) => ({ ...hook, matcher: (ctx) => groups[group] && hook.matcher(ctx) }));
  }

  return {
    id: PLUGIN_ID,
    init(ctx) {
      const plugins = ctx.options.plugins ?? [];

      checkOrder(plugins);
      Object.assign(groups, groupsOf(plugins as PluginLike[]));
      checkEvents(options.audit, plugins as PluginLike[]);

      return {
        ...(groups.apiKey ? { context: { adapter: apiKey.watch(ctx.adapter) } } : {}),
        options: {
          databaseHooks: coreDatabaseHooks(write, async (update) => {
            if (groups.twoFactor) await twoFactorUpdate(write, update);
            if (groups.admin) await adminUpdate(write, update);
            if (groups.username) await usernameUpdate(write, update);
            if (groups.phoneNumber) await phoneNumberUpdate(write, update);
          }) as never,
        },
      };
    },
    endpoints: {
      listAuditeurActivity: activityEndpoint(options),
    },
    hooks: {
      before: [
        ...core.before,
        ...when('twoFactor', twoFactor.before),
        ...when('admin', admin.before),
        ...when('organization', organization.before),
        ...when('teams', teams.before),
        ...when('roles', roles.before),
        ...when('passkey', passkey.before),
        ...when('apiKey', apiKey.before),
        ...when('sso', sso.before),
        ...when('phoneNumber', phoneNumber.before),
      ],
      after: [
        ...core.after,
        ...when('twoFactor', twoFactor.after),
        ...when('admin', admin.after),
        ...when('organization', organization.after),
        ...when('teams', teams.after),
        ...when('roles', roles.after),
        ...when('passkey', passkey.after),
        ...when('apiKey', apiKey.after),
        ...when('sso', sso.after),
      ],
    },
  } satisfies BetterAuthPlugin;
}

/**
 * better-auth runs the plugins' `after` hooks in the order they are listed. A plugin listed
 * after this one could still change the session, such as `twoFactor` removing the one a
 * password sign-in made, and this one would have logged a sign-in that did not happen. Cookie
 * plugins only copy cookies, and better-auth wants them last.
 */
function checkOrder(plugins: readonly BetterAuthPlugin[]): void {
  const index = plugins.findIndex((plugin) => plugin.id === PLUGIN_ID);
  const later = plugins
    .slice(index + 1)
    .filter((plugin) => (plugin.hooks?.after?.length ?? 0) > 0 && !plugin.id.endsWith('cookies'))
    .map((plugin) => plugin.id);

  if (later.length > 0) {
    throw new AuditConfigError(
      `The auditeur plugin must come after ${later.join(', ')} in better-auth's plugins: they run after it and can change the session it logs. Only a cookie plugin, such as sveltekitCookies, may come after it.`,
    );
  }
}

/**
 * Fails at start, not at the first sign-in, when `audit` is not an instance or an event the
 * plugin writes is missing.
 */
function checkEvents(audit: AuditInstance, plugins: readonly PluginLike[]): void {
  const instance = writerOf(audit);
  const missing = Object.values(betterAuthEvents(plugins))
    .filter((event) => !instance.has(event))
    .map((event) => event.action);

  if (missing.length > 0) {
    throw new AuditConfigError(
      `The auditeur plugin writes ${missing.join(', ')}, which the Auditeur instance does not have. Spread betterAuthEvents(plugins), with the same plugins you give better-auth, into auditeur({ events }).`,
    );
  }
}
