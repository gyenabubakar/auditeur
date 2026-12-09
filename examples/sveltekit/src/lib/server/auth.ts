// Sign-in with better-auth. Sign-ins, failed sign-ins and sign-outs go into the audit log
// through the helpers in `auditeur/integrations/better-auth`.
import { AuthLoginFailed, AuthLoginSucceeded, AuthLogout } from 'auditeur/events/auth';
import {
  fromBetterAuthSession,
  loginFailedInput,
  loginSucceededInput,
} from 'auditeur/integrations/better-auth';
import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { APIError, createAuthMiddleware, getIP, getSessionFromCtx } from 'better-auth/api';
import { sveltekitCookies } from 'better-auth/svelte-kit';
import { eq } from 'drizzle-orm';
import type { BetterAuthHookContext } from 'auditeur/integrations/better-auth';
import type { BetterAuthPlugin } from 'better-auth';
import { db } from '#lib/server/db/db.ts';
import { accounts, members, sessions, users, verifications } from '#lib/server/db/schema.ts';
import { findMemberByEmail, TENANT } from '#lib/server/members.ts';
import { BETTER_AUTH_SECRET, BETTER_AUTH_URL } from '$app/env/private';
import { getRequestEvent } from '$app/server';

function ipOf(ctx: BetterAuthHookContext & { context: { options?: unknown } }): string | null {
  return ctx.headers ? getIP(ctx.headers, ctx.context.options as never) : null;
}

/**
 * A plugin, not `hooks.after`: plugins run after better-auth's own hooks, so a session another
 * plugin removes (such as two-factor) is never logged as a sign-in. It goes after every plugin
 * that changes the session.
 */
const auditLog = {
  id: 'audit-log',
  hooks: {
    after: [
      {
        matcher: () => true,
        handler: createAuthMiddleware(async (ctx) => {
          const ip = ipOf(ctx);
          const failed = loginFailedInput(ctx, { ip });

          if (failed) {
            // When the email is a member's, the entry is about them: their key encrypts it,
            // so it is readable, and erasing them hides it.
            const member = await findMemberByEmail(failed.metadata.identifier);

            await AuthLoginFailed.log({
              tenantId: TENANT,
              ...failed,
              ...(member === null ? {} : { affectedUser: { id: member.id, email: member.email } }),
            });

            return;
          }

          const login = loginSucceededInput(ctx, { ip });

          if (login) await AuthLoginSucceeded.log({ tenantId: TENANT, ...login });
        }),
      },
    ],
  },
} satisfies BetterAuthPlugin;

export const auth = betterAuth({
  secret: BETTER_AUTH_SECRET,
  baseURL: BETTER_AUTH_URL,
  database: drizzleAdapter(db, {
    provider: 'pg',
    schema: { user: users, session: sessions, account: accounts, verification: verifications },
  }),
  emailAndPassword: { enabled: true },
  databaseHooks: {
    user: {
      create: {
        // Only the example's members may sign up: each one signs in as their member row.
        // Demo only: with no email verification, whoever signs up first owns that member.
        async before(user) {
          const [member] = await db.select().from(members).where(eq(members.email, user.email));

          if (member === undefined) {
            throw new APIError('FORBIDDEN', { message: 'Only members can sign up' });
          }

          return { data: { ...user, name: member.name } };
        },
      },
    },
  },
  hooks: {
    before: createAuthMiddleware(async (ctx) => {
      // After sign-out the session is gone, so read it before.
      if (ctx.path !== '/sign-out') return;

      const session = await getSessionFromCtx(ctx);
      const context = fromBetterAuthSession(ctx, { session, ip: ipOf(ctx) });

      if (context) await AuthLogout.log({ tenantId: TENANT, ...context });
    }),
  },
  // sveltekitCookies sets the cookies of calls made from form actions; better-auth wants it last.
  plugins: [auditLog, sveltekitCookies(getRequestEvent)],
});
