import { createAuthMiddleware, getIP, getSessionFromCtx } from 'better-auth/api';
import type { BetterAuthPlugin } from 'better-auth';
import {
  AuthLoginFailed,
  AuthLoginSucceeded,
  AuthLogout,
  AuthPasswordChanged,
} from '~/catalog/auth.ts';
import { AuditConfigError } from '~/errors.ts';
import type { AuditWriter } from '~/auditeur.ts';
import type { UserRef } from '~/events/inputs.ts';
import {
  fromBetterAuthSession,
  loginFailedInput,
  loginSucceededInput,
  passwordChangedInput,
} from './helpers.ts';
import type { BetterAuthHookContext } from './helpers.ts';

/** The events the plugin writes. Add them to `auditeur({ events })`. */
export const BETTER_AUTH_EVENTS = [
  AuthLoginSucceeded,
  AuthLoginFailed,
  AuthLogout,
  AuthPasswordChanged,
] as const;

export interface TenantRequest {
  /** The user the entry is about, or `null` for a failed sign-in with an unknown identifier. */
  user: UserRef | null;
  /** The better-auth request, to read a header or the path. */
  ctx: BetterAuthHookContext;
}

export interface AuditeurPluginOptions<Tx> {
  /** Your Auditeur instance. Its `events` must include `BETTER_AUTH_EVENTS`. */
  audit: AuditWriter<Tx>;
  /** The tenant of each entry: one id for a single-tenant app, or a function of the request. */
  tenantId: string | ((request: TenantRequest) => string | Promise<string>);
  /**
   * Opens a transaction for `auth.password_changed`, which is not `standalone`. better-auth has
   * already saved the new password by then, in its own transaction, so the entry gets its own:
   * `transaction: (write) => db.transaction(write)`.
   */
  transaction: (write: (tx: Tx) => Promise<unknown>) => Promise<unknown>;
}

const PLUGIN_ID = 'auditeur';

/**
 * A better-auth plugin that writes sign-ins, failed sign-ins, sign-outs and password changes
 * to the audit log. List it after every plugin that changes the session (such as `twoFactor`),
 * and before a cookie plugin such as `sveltekitCookies`, which better-auth wants last.
 */
export function auditeur<Tx>(options: AuditeurPluginOptions<Tx>) {
  const { audit, transaction } = options;

  function tenantOf(user: UserRef | null, ctx: BetterAuthHookContext): Promise<string> | string {
    return typeof options.tenantId === 'string'
      ? options.tenantId
      : options.tenantId({ user, ctx });
  }

  return {
    id: PLUGIN_ID,
    init(ctx) {
      checkOrder(ctx.options.plugins ?? []);
    },
    hooks: {
      before: [
        {
          // After sign-out the session is gone, so it is read before.
          matcher: (ctx) => ctx.path === '/sign-out',
          handler: createAuthMiddleware(async (ctx) => {
            const session = await getSessionFromCtx(ctx);
            const context = fromBetterAuthSession(ctx, { session, ip: ipOf(ctx) });

            if (context === null) return;

            await audit.log(AuthLogout, {
              tenantId: await tenantOf(context.actor.user, ctx),
              ...context,
            });
          }),
        },
      ],
      after: [
        {
          matcher: () => true,
          handler: createAuthMiddleware(async (ctx) => {
            const ip = ipOf(ctx);
            const failed = loginFailedInput(ctx, { ip });

            if (failed !== null) {
              const user = await userByEmail(ctx, failed.metadata.identifier);

              await audit.log(AuthLoginFailed, {
                tenantId: await tenantOf(user, ctx),
                ...failed,
                // The identifier is then encrypted under that person's key: erasing them hides it.
                ...(user === null ? {} : { affectedUser: user }),
              });

              return;
            }

            const login = loginSucceededInput(ctx, { ip });

            if (login !== null) {
              await audit.log(AuthLoginSucceeded, {
                tenantId: await tenantOf(login.actor.user, ctx),
                ...login,
              });
            }

            const changed = passwordChangedInput(ctx, { ip });

            if (changed !== null) {
              const tenantId = await tenantOf(changed.actor.user, ctx);

              await transaction((tx) =>
                audit.log(AuthPasswordChanged, { tx, tenantId, ...changed } as never),
              );
            }
          }),
        },
      ],
    },
  } satisfies BetterAuthPlugin;
}

function ipOf(ctx: BetterAuthHookContext & { context: { options: object } }): string | null {
  return ctx.headers ? getIP(ctx.headers, ctx.context.options as never) : null;
}

/** The account an identifier names, when it is an email better-auth knows. */
async function userByEmail(
  ctx: Parameters<Parameters<typeof createAuthMiddleware>[0]>[0],
  identifier: string,
): Promise<UserRef | null> {
  if (!identifier.includes('@')) return null;

  const found = await ctx.context.internalAdapter.findUserByEmail(identifier.toLowerCase());

  return found === null
    ? null
    : { id: found.user.id, email: found.user.email, name: found.user.name };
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
