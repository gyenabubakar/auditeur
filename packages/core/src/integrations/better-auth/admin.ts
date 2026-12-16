import { getSessionFromCtx } from 'better-auth/api';
import { AuthPasswordChanged, AuthSessionsRevoked } from '~/catalog/auth.ts';
import { ImpersonationEnded, ImpersonationStarted } from '~/catalog/impersonation.ts';
import { UserBanned, UserRoleUpdated, UserUnbanned } from '~/catalog/users.ts';
import { rememberUser } from './core.ts';
import {
  BETTER_AUTH_ACTOR,
  bodyOf,
  on,
  requestState,
  returnedOf,
  userById,
  userRef,
} from './record.ts';
import type { UserUpdate } from './core.ts';
import type { Ctx, Hook, Write } from './record.ts';

const STOP = '/admin/stop-impersonating';
const REVOKE_ONE = '/admin/revoke-user-session';

export function adminHooks(write: Write): { before: Hook[]; after: Hook[] } {
  return {
    before: [
      // The user an admin is about to change, as it is now, for the entry's `before`.
      {
        ...on('every', async (ctx) => {
          const userId = bodyOf(ctx).userId;

          if (typeof userId !== 'string') return;

          const user = await ctx.context.internalAdapter.findUserById(userId);

          if (user !== null) rememberUser(ctx, user);
        }),
        matcher: (ctx) => (ctx.path ?? '').startsWith('/admin/'),
      },
      // After this the impersonated session is gone, so who was acting is read first.
      on([STOP], async (ctx) => {
        const session = await getSessionFromCtx(ctx);
        const operatorId = session?.session.impersonatedBy;

        if (session === null || typeof operatorId !== 'string') return;

        const operator = await userById(ctx, operatorId);

        requestState(ctx).set('impersonation', {
          operator: operator ?? { id: operatorId },
          subject: userRef(session.user),
        });
      }),
      on([REVOKE_ONE], async (ctx) => {
        const token = bodyOf(ctx).sessionToken;

        if (typeof token !== 'string') return;

        const found = await ctx.context.internalAdapter.findSession(token);

        if (found !== null) requestState(ctx).set('sessionOwner', userRef(found.user));
      }),
    ],
    after: [
      on(['/admin/impersonate-user'], async (ctx) => {
        const returned = returnedOf<{ user?: { id: string } }>(ctx);
        const admin = ctx.context.session?.user;

        if (returned?.user === undefined || admin === undefined) return;

        const subject = userRef(returned.user);

        await write(ctx, ImpersonationStarted, {
          actor: { type: 'impersonation', operator: userRef(admin), subject },
          affectedUser: subject,
          metadata: {},
        });
      }),
      on([STOP], async (ctx) => {
        const impersonation = requestState(ctx).get('impersonation') as
          { operator: { id: string }; subject: { id: string } } | undefined;

        if (returnedOf(ctx) === null || impersonation === undefined) return;

        await write(ctx, ImpersonationEnded, {
          actor: { type: 'impersonation', ...impersonation },
          affectedUser: impersonation.subject,
        });
      }),
      on(['/admin/set-user-password'], async (ctx) => {
        const user = await targetOf(ctx);

        if (returnedOf(ctx) === null || user === null) return;

        await write(ctx, AuthPasswordChanged, { affectedUser: user, metadata: { reset: false } });
      }),
      on(['/admin/revoke-user-sessions'], async (ctx) => {
        const user = await targetOf(ctx);

        if (returnedOf(ctx)?.success !== true || user === null) return;

        await write(ctx, AuthSessionsRevoked, {
          affectedUser: user,
          metadata: { reason: 'admin' },
        });
      }),
      on([REVOKE_ONE], async (ctx) => {
        const owner = requestState(ctx).get('sessionOwner') as { id: string } | undefined;

        if (returnedOf(ctx)?.success !== true || owner === undefined) return;

        await write(ctx, AuthSessionsRevoked, {
          affectedUser: owner,
          metadata: { count: 1, reason: 'admin' },
        });
      }),
    ],
  };
}

/** A role or ban changed, by any endpoint: an admin's, or better-auth lifting an expired ban. */
export async function adminUpdate(write: Write, update: UserUpdate): Promise<void> {
  const { ctx, patch, user, before } = update;
  const affectedUser = userRef(user);
  // An expired ban is lifted while the user signs in: no one is signed in to have done it.
  const actor = ctx?.context.session ? {} : { actor: BETTER_AUTH_ACTOR };

  if ('role' in patch && before?.role !== user.role) {
    await write(ctx, UserRoleUpdated, {
      ...actor,
      affectedUser,
      changes: {
        before: typeof before?.role === 'string' ? { role: before.role } : null,
        after: { role: String(user.role) },
      },
    });
  }

  if ('banned' in patch && patch.banned === true) {
    const expiresAt = user.banExpires ? new Date(user.banExpires as string).toISOString() : null;

    await write(ctx, UserBanned, {
      ...actor,
      affectedUser,
      metadata: {
        ...(typeof user.banReason === 'string' ? { reason: user.banReason } : {}),
        ...(expiresAt === null ? {} : { expiresAt }),
      },
    });
  } else if (
    'banned' in patch &&
    patch.banned === false &&
    (before === null || before.banned === true)
  ) {
    await write(ctx, UserUnbanned, { ...actor, affectedUser });
  }
}

async function targetOf(ctx: Ctx) {
  const userId = bodyOf(ctx).userId;

  return typeof userId === 'string' ? await userById(ctx, userId) : null;
}
