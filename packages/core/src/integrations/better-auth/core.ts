import { getSessionFromCtx } from 'better-auth/api';
import {
  AuthAccountLinked,
  AuthAccountUnlinked,
  AuthEmailChanged,
  AuthLoginFailed,
  AuthLoginSucceeded,
  AuthLogout,
  AuthPasswordChanged,
  AuthSessionsRevoked,
  AuthUserCreated,
  AuthUserDeleted,
} from '~/catalog/auth.ts';
import type { ActorInput, UserRef } from '~/events/inputs.ts';
import { loginFailedInput, loginMethodOf, loginSucceededInput } from './helpers.ts';
import {
  bodyOf,
  isObject,
  on,
  requestState,
  returnedOf,
  sessionActor,
  userByEmail,
  userById,
  userRef,
} from './record.ts';
import type { Ctx, Hook, Write } from './record.ts';

const SIGN_OUT = '/sign-out';
const RESET_PASSWORD = '/reset-password';
const REVOKE_SESSION = '/revoke-session';

export function coreHooks(write: Write): { before: Hook[]; after: Hook[] } {
  return {
    before: [
      // After sign-out the session is gone, so who it was is read before. The entry is written
      // after: a sign-out must end the session even when the audit write then fails.
      on([SIGN_OUT], async (ctx) => {
        const session = await getSessionFromCtx(ctx);
        const actor = await sessionActor(ctx, session);

        if (session !== null && actor !== null) {
          requestState(ctx).set('logout', { actor, affectedUser: userRef(session.user) });
        }
      }),
      // The link's token is used up by the reset: whose it is must be read first.
      on([RESET_PASSWORD], async (ctx) => {
        const token = bodyOf(ctx).token ?? (ctx.query as { token?: unknown } | undefined)?.token;

        if (typeof token !== 'string') return;

        const found = await ctx.context.internalAdapter.findVerificationValue(
          `reset-password:${token}`,
        );

        if (found !== null) requestState(ctx).set('resetUserId', found.value);
      }),
      // better-auth answers success for a token that is not the user's, and removes nothing.
      on([REVOKE_SESSION], async (ctx) => {
        const token = bodyOf(ctx).token;
        const userId = (await getSessionFromCtx(ctx))?.user.id;

        if (typeof token !== 'string' || userId === undefined) return;

        const found = await ctx.context.internalAdapter.findSession(token);

        if (found?.session.userId === userId) requestState(ctx).set('ownSession', true);
      }),
    ],
    after: [
      on('every', async (ctx) => {
        const failed = loginFailedInput(ctx);

        if (failed !== null) {
          const user = await userByEmail(ctx, failed.metadata.identifier);

          // The identifier is then encrypted under that person's key: erasing them hides it.
          await write(ctx, AuthLoginFailed, {
            actor: failed.actor,
            affectedUser: user,
            metadata: { ...failed.metadata },
          });

          return;
        }

        const login = loginSucceededInput(ctx);

        if (login !== null) {
          await write(ctx, AuthLoginSucceeded, {
            actor: login.actor,
            affectedUser: login.actor.user,
            metadata: { ...login.metadata },
          });
        }
      }),
      on([SIGN_OUT], async (ctx) => {
        const logout = requestState(ctx).get('logout') as
          { actor: ActorInput; affectedUser: UserRef } | undefined;

        if (returnedOf(ctx) === null || logout === undefined) return;

        await write(ctx, AuthLogout, logout);
      }),
      on(['/change-password'], async (ctx) => {
        const user = ctx.context.session?.user;

        if (returnedOf(ctx) === null || user === undefined) return;

        const affectedUser = userRef(user);

        await write(ctx, AuthPasswordChanged, { affectedUser, metadata: { reset: false } });

        if (bodyOf(ctx).revokeOtherSessions === true) {
          await write(ctx, AuthSessionsRevoked, {
            affectedUser,
            metadata: { reason: 'password_changed' },
          });
        }
      }),
      on([RESET_PASSWORD], async (ctx) => {
        const userId = requestState(ctx).get('resetUserId');

        if (returnedOf(ctx) === null || typeof userId !== 'string') return;

        const user = await userById(ctx, userId);

        if (user === null) return;

        const actor = { type: 'user', user } as const;

        await write(ctx, AuthPasswordChanged, {
          actor,
          affectedUser: user,
          metadata: { reset: true },
        });

        if (ctx.context.options.emailAndPassword?.revokeSessionsOnPasswordReset === true) {
          await write(ctx, AuthSessionsRevoked, {
            actor,
            affectedUser: user,
            metadata: { reason: 'password_reset' },
          });
        }
      }),
      on([REVOKE_SESSION, '/revoke-sessions', '/revoke-other-sessions'], async (ctx) => {
        const user = ctx.context.session?.user;
        const single = ctx.path === REVOKE_SESSION;

        if (returnedOf(ctx) === null || user === undefined) return;

        if (single && requestState(ctx).get('ownSession') !== true) return;

        await write(ctx, AuthSessionsRevoked, {
          affectedUser: userRef(user),
          metadata: single ? { count: 1, reason: 'user' } : { reason: 'user' },
        });
      }),
    ],
  };
}

interface Row {
  id: string;
  email?: unknown;
  name?: unknown;
  [key: string]: unknown;
}

interface AccountRow {
  userId: string;
  providerId: string;
}

/** A change to a user row, with what was asked and the row as it now is. */
export interface UserUpdate {
  ctx: Ctx | null;
  patch: Record<string, unknown>;
  user: Row;
  /** The row before the change, when the request read it. */
  before: Row | null;
}

/**
 * better-auth's database hooks for the user and account tables: they see every change,
 * whichever endpoint or plugin made it. `onUpdate` gets each change to a user row.
 */
export function coreDatabaseHooks(write: Write, onUpdate: (update: UserUpdate) => Promise<void>) {
  return {
    user: {
      create: {
        async after(user: Row, context?: Ctx | null) {
          // `undefined` when the change is made outside a request.
          const ctx = context ?? null;

          if (ctx !== null) requestState(ctx).set(`created:${user.id}`, true);

          const affectedUser = userRef(user);
          const path = ctx?.path ?? '';
          const byAdmin = path.startsWith('/admin/');
          let actor: ActorInput | null = { type: 'user', user: affectedUser };

          if (byAdmin) actor = await sessionActor(ctx);

          await write(ctx, AuthUserCreated, {
            ...(actor === null ? {} : { actor }),
            affectedUser,
            metadata: { method: byAdmin ? 'admin' : loginMethodOf(path) },
          });
        },
      },
      update: {
        async before(patch: Record<string, unknown>, context?: Ctx | null) {
          // `undefined` when the change is made outside a request.
          const ctx = context ?? null;

          if (ctx === null) return;

          const state = requestState(ctx);
          const patches = (state.get('patches') as Record<string, unknown>[] | undefined) ?? [];

          patches.push(patch);
          state.set('patches', patches);
        },
        async after(user: Row, context?: Ctx | null) {
          // `undefined` when the change is made outside a request.
          const ctx = context ?? null;

          if (ctx === null) return;

          const patches = requestState(ctx).get('patches') as Record<string, unknown>[] | undefined;
          // Taken off the list only once logged: better-auth 1.6 runs a hook that threw once
          // more, and that second run must fail the same way, not find no change to log.
          const patch = patches?.[0];

          if (patches === undefined || patch === undefined) return;

          const before = beforeOf(ctx, user.id);

          if ('email' in patch) {
            const email = (before?.email as string | undefined) ?? tokenEmail(ctx);
            const affectedUser = userRef(user);

            await write(ctx, AuthEmailChanged, {
              ...(ctx.context.session ? {} : { actor: { type: 'user', user: affectedUser } }),
              affectedUser,
              changes: {
                before: email === undefined ? null : { email },
                after: { email: user.email },
              },
            });
          }

          await onUpdate({ ctx, patch, user, before });
          patches.shift();
        },
      },
      delete: {
        async after(user: Row, context?: Ctx | null) {
          // `undefined` when the change is made outside a request.
          const ctx = context ?? null;

          await write(ctx, AuthUserDeleted, { affectedUser: userRef(user) });
        },
      },
    },
    account: {
      create: {
        async after(account: AccountRow, context?: Ctx | null) {
          // `undefined` when the change is made outside a request.
          const ctx = context ?? null;

          // Sign-up makes the user and their first account together: that is not a link.
          if (ctx === null || requestState(ctx).get(`created:${account.userId}`) === true) return;

          const affectedUser = await userById(ctx, account.userId);

          if (affectedUser === null) return;

          const actor = (await sessionActor(ctx)) ?? { type: 'user' as const, user: affectedUser };

          // A password added to an account that signed in another way. A reset can add one too:
          // the reset hook logs that.
          if (account.providerId === 'credential') {
            if (ctx?.path === RESET_PASSWORD) return;

            await write(ctx, AuthPasswordChanged, {
              actor,
              affectedUser,
              metadata: { reset: false },
            });

            return;
          }

          await write(ctx, AuthAccountLinked, {
            actor,
            affectedUser,
            metadata: { provider: account.providerId },
          });
        },
      },
      // Accounts are also removed with their user, or when better-auth cleans up after an
      // unverified sign-up: only the unlink endpoint is an unlink.
      delete: {
        async after(account: AccountRow, context?: Ctx | null) {
          // `undefined` when the change is made outside a request.
          const ctx = context ?? null;

          if (ctx?.path !== '/unlink-account') return;

          const affectedUser = await userById(ctx, account.userId);

          if (affectedUser === null) return;

          await write(ctx, AuthAccountUnlinked, {
            affectedUser,
            metadata: { provider: account.providerId },
          });
        },
      },
    },
  };
}

/** Remembers a user row as it was, for the change a later hook of this request logs. */
export function rememberUser(ctx: Ctx, user: Row): void {
  requestState(ctx).set(`user:${user.id}`, user);
}

function beforeOf(ctx: Ctx, id: string): Row | null {
  const remembered = requestState(ctx).get(`user:${id}`) as Row | undefined;
  const sessionUser = ctx.context.session?.user as Row | undefined;

  return remembered ?? (sessionUser?.id === id ? sessionUser : null);
}

/**
 * The old address, from the change-email link opened with no session. better-auth has
 * checked the token's signature before it changes anything, so its payload can be read.
 */
function tokenEmail(ctx: Ctx): string | undefined {
  const token = (ctx.query as { token?: unknown } | undefined)?.token;

  if (typeof token !== 'string') return undefined;

  try {
    const payload: unknown = JSON.parse(
      atob(token.split('.')[1]!.replaceAll('-', '+').replaceAll('_', '/')),
    );

    return isObject(payload) && typeof payload.email === 'string' ? payload.email : undefined;
  } catch {
    return undefined;
  }
}
