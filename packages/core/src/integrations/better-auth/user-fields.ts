import { getSessionFromCtx } from 'better-auth/api';
import { AuthPhoneNumberChanged, AuthUsernameChanged } from '~/catalog/auth.ts';
import { rememberUser } from './core.ts';
import { bodyOf, on, stringOf, userRef } from './record.ts';
import type { UserUpdate } from './core.ts';
import type { Hook, Write } from './record.ts';

/**
 * `/phone-number/verify` changes the number without reading the session into the context, so
 * the old number is read first.
 */
export function phoneNumberHooks(): { before: Hook[] } {
  return {
    before: [
      on(['/phone-number/verify'], async (ctx) => {
        if (bodyOf(ctx).updatePhoneNumber !== true) return;

        const session = await getSessionFromCtx(ctx);

        if (session !== null) rememberUser(ctx, session.user);
      }),
    ],
  };
}

/** The `username` plugin: a new username, from any endpoint. Setting one at sign-up is not a change. */
export async function usernameUpdate(write: Write, update: UserUpdate): Promise<void> {
  await fieldUpdate(write, update, 'username');
}

/** The `phoneNumber` plugin: a new number. Verifying the same number again is not a change. */
export async function phoneNumberUpdate(write: Write, update: UserUpdate): Promise<void> {
  await fieldUpdate(write, update, 'phoneNumber');
}

const EVENTS = { username: AuthUsernameChanged, phoneNumber: AuthPhoneNumberChanged };

async function fieldUpdate(
  write: Write,
  update: UserUpdate,
  field: keyof typeof EVENTS,
): Promise<void> {
  const { ctx, patch, user, before } = update;
  const now = stringOf(user[field]);
  const old = stringOf(before?.[field]);

  if (!(field in patch) || now === old) return;

  const affectedUser = userRef(user);

  await write(ctx, EVENTS[field], {
    ...(ctx?.context.session ? {} : { actor: { type: 'user', user: affectedUser } }),
    affectedUser,
    changes: {
      before: old === null ? null : { [field]: old },
      after: now === null ? null : { [field]: now },
    },
  });
}
