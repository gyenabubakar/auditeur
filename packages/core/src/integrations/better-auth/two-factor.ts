import {
  AuthLoginBlocked,
  AuthLoginFailed,
  AuthMfaBackupCodesRegenerated,
  AuthMfaDisabled,
  AuthMfaEnabled,
} from '~/catalog/auth.ts';
import {
  bodyOf,
  isObject,
  on,
  requestState,
  returnedOf,
  returnedValue,
  userById,
  userRef,
} from './record.ts';
import type { UserUpdate } from './core.ts';
import type { Ctx, Hook, Write } from './record.ts';

const VERIFY = [
  '/two-factor/verify-totp',
  '/two-factor/verify-otp',
  '/two-factor/verify-backup-code',
];

/** Codes after which better-auth refuses more tries for a while. */
const LOCKED = new Set(['ACCOUNT_TEMPORARILY_LOCKED', 'TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE']);

export function twoFactorHooks(write: Write): { before: Hook[]; after: Hook[] } {
  return {
    // better-auth deletes the challenge on the try that hits the limit: read its user first.
    before: [
      on(VERIFY, async (ctx) => {
        requestState(ctx).set('pendingUserId', await pendingSignIn(ctx));
      }),
    ],
    after: [
      on(['/two-factor/generate-backup-codes'], async (ctx) => {
        const user = ctx.context.session?.user;

        if (returnedOf(ctx) === null || user === undefined) return;

        await write(ctx, AuthMfaBackupCodesRegenerated, { affectedUser: userRef(user) });
      }),
      // A wrong code in the second step of a sign-in. A signed-in user checking a code while
      // setting two-factor up is not signing in.
      on(VERIFY, async (ctx) => {
        const code = errorCode(ctx);

        if (code === null) return;

        const userId = requestState(ctx).get('pendingUserId') as string | null | undefined;
        const user = typeof userId === 'string' ? await userById(ctx, userId) : null;

        if (user === null) return;

        const actor = { type: 'anonymous' } as const;
        const identifier = user.email ?? user.id;

        if (LOCKED.has(code)) {
          await write(ctx, AuthLoginBlocked, {
            actor,
            affectedUser: user,
            metadata: { identifier, reason: 'account_locked' },
          });
        } else {
          await write(ctx, AuthLoginFailed, {
            actor,
            affectedUser: user,
            metadata: { identifier, reason: 'mfa_failed' },
          });
        }
      }),
    ],
  };
}

/**
 * `twoFactorEnabled` changes only when two-factor is really on or off: for an authenticator
 * app, on the first good code after `/two-factor/enable`, not on enable itself.
 */
export async function twoFactorUpdate(write: Write, update: UserUpdate): Promise<void> {
  if (!('twoFactorEnabled' in update.patch) || update.ctx === null) return;

  const enabled = update.patch.twoFactorEnabled === true;

  await write(update.ctx, enabled ? AuthMfaEnabled : AuthMfaDisabled, {
    affectedUser: userRef(update.user),
    metadata: { method: methodOf(update.ctx) },
  });
}

function methodOf(ctx: Ctx): string {
  switch (ctx.path) {
    case '/two-factor/verify-otp':
      return 'otp';

    case '/two-factor/enable':
      return bodyOf(ctx).method === 'otp' ? 'otp' : 'totp';

    case '/two-factor/verify-totp':
      return 'totp';

    default:
      return 'two_factor';
  }
}

function errorCode(ctx: Ctx): string | null {
  const returned = returnedValue(ctx);

  if (!isObject(returned) || typeof returned.statusCode !== 'number' || returned.statusCode < 400) {
    return null;
  }

  if (isObject(returned.body) && typeof returned.body.code === 'string') return returned.body.code;

  return String(returned.statusCode);
}

/** The user of a sign-in waiting for its second factor, from better-auth's signed cookie. */
async function pendingSignIn(ctx: Ctx): Promise<string | null> {
  const cookie = ctx.context.createAuthCookie('two_factor');
  const key = await ctx.getSignedCookie(cookie.name, ctx.context.secret);

  if (typeof key !== 'string' || key === '') return null;

  const found = await ctx.context.internalAdapter.findVerificationValue(key);

  return found === null ? null : found.value;
}
