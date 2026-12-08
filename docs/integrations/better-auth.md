# better-auth

`auditeur/integrations/better-auth` turns better-auth's hook context into input for the auth
events of the catalog (`auditeur/events/auth`). These are plain functions: you call them from
better-auth's own hooks, and nothing changes how better-auth works. The module imports nothing
from better-auth, so apps without it are not affected.

| Function                               | Returns                                                              | For                   |
| -------------------------------------- | -------------------------------------------------------------------- | --------------------- |
| `loginSucceededInput(ctx, options?)`   | `{ actor, origin, metadata }` when this request signed the user in   | `AuthLoginSucceeded`  |
| `loginFailedInput(ctx, options?)`      | `{ actor, origin, metadata }` for a sign-in that better-auth refused | `AuthLoginFailed`     |
| `passwordChangedInput(ctx, options?)`  | `{ actor, affectedUser, origin, metadata }` after `/change-password` | `AuthPasswordChanged` |
| `fromBetterAuthSession(ctx, options?)` | `{ actor, origin }` for the signed-in user                           | `AuthLogout`, others  |

Each returns `null` when the request is not one it records. The output is accepted as it is by
the catalog event's `log()`; you add `tenantId`, and `tx` where the event needs one.

## The hooks

```ts
import {
  AuthLoginFailed,
  AuthLoginSucceeded,
  AuthLogout,
  AuthPasswordChanged,
} from 'auditeur/events/auth';
import {
  fromBetterAuthSession,
  loginFailedInput,
  loginSucceededInput,
  passwordChangedInput,
} from 'auditeur/integrations/better-auth';
import { betterAuth } from 'better-auth';
import { createAuthMiddleware, getIP, getSessionFromCtx } from 'better-auth/api';
import { twoFactor } from 'better-auth/plugins';
import type { BetterAuthPlugin } from 'better-auth';

function ipOf(ctx) {
  return ctx.headers ? getIP(ctx.headers, ctx.context.options) : null;
}

const auditLog = {
  id: 'audit-log',
  hooks: {
    after: [
      {
        matcher: () => true,
        handler: createAuthMiddleware(async (ctx) => {
          const ip = ipOf(ctx);
          const failed = loginFailedInput(ctx, { ip });

          if (failed) return void (await AuthLoginFailed.log({ tenantId, ...failed }));

          const login = loginSucceededInput(ctx, { ip });

          if (login) await AuthLoginSucceeded.log({ tenantId, ...login });

          const changed = passwordChangedInput(ctx, { ip });

          if (changed) {
            await db.transaction((tx) => AuthPasswordChanged.log({ tx, tenantId, ...changed }));
          }
        }),
      },
    ],
  },
} satisfies BetterAuthPlugin;

export const auth = betterAuth({
  // …
  // After every plugin that changes the session, such as twoFactor.
  plugins: [twoFactor(), auditLog],
  hooks: {
    before: createAuthMiddleware(async (ctx) => {
      // After sign-out the session is gone, so read it before.
      if (ctx.path !== '/sign-out') return;

      const session = await getSessionFromCtx(ctx);
      const context = fromBetterAuthSession(ctx, { session, ip: ipOf(ctx) });

      if (context) await AuthLogout.log({ tenantId, ...context });
    }),
  },
});
```

`tenantId` is yours to find, for example from the user's organization.

**Why a plugin, not `hooks.after`:** better-auth runs `hooks.after` before the plugins' own
`after` hooks. With `twoFactor`, a password sign-in first creates a session; then the plugin's
hook deletes it and asks for the code. A `hooks.after` hook still sees that session and would
record a login that did not happen. A plugin listed after `twoFactor` runs after it, and sees
no session until the code is verified.

**`AuthPasswordChanged` needs a `tx`.** better-auth has already saved the new password when
the `after` hook runs, in its own transaction, so the entry cannot share it. Write it in a
transaction of its own, as above: `db.transaction` stands for however your database opens one,
and `tx` is what you pass to `log()` everywhere else.

## What each field holds

- **actor**: `{ type: 'user', user: { id, email, name } }`. The user comes from the session
  this request created (`ctx.context.newSession`), else the current session
  (`ctx.context.session`, set on endpoints that need one, such as `/change-password`), else
  `options.session`. A failed sign-in has the `anonymous` actor.
- **origin.ip**: `options.ip`. Pass `getIP()` from `better-auth/api`, as above: it follows your
  `advanced.ipAddress` settings and trusted proxies. When you leave it out, only a session
  created by this request gives an IP. An older session's stored IP is where it signed in, not
  where this request came from, so it is not used.
- **origin.userAgent**: the request's `User-Agent` header.
- **Successful sign-in, `metadata`**: `method` is `password` (email, username, phone number,
  sign-up), `oauth` (social and one-tap), `magic_link` or `email_otp`; for other paths it is the
  path, such as `siwe/verify`, unless you pass `options.method`. `mfa` is `true` when the
  sign-in ended with a two-factor code.
- **Failed sign-in, `metadata`**: `identifier` is the email, else the username that was tried,
  else `unknown` (as for a refused social sign-in). The password and the rest of the body are
  never read. `reason` is `invalid_credentials` for a wrong email, username or password, else
  better-auth's error code in lower case, such as `provider_not_found`.
- **Password change**: `affectedUser` is the actor (people change their own password here),
  and `metadata` is `{ reset: false }`.

`AuthLoginFailed` encrypts `identifier` under the affected user's key. The helper cannot know
whose account the identifier names; if you look it up, add `affectedUser: { id }` so erasing
that person hides it. Without it, the identifier is encrypted under the entry's own key.

The session id is not used as `requestId`: it stays the same across many requests.

## When each helper returns `null`

- `loginSucceededInput()`: unless this request created a session and the user had none before.
  So sign-in and sign-up (when better-auth signs the user in) count, and with two-factor, the
  verified code counts. Enabling two-factor, which replaces the session, does not.
- `loginFailedInput()`: unless the path starts with `/sign-in/` and better-auth answered with
  an error. A wrong two-factor code (`/two-factor/verify-…`) is not on that path; log it
  yourself if you need it.
- `passwordChangedInput()`: unless the path is `/change-password` and it worked. A reset by
  email link (`/reset-password`) has no session to read the user from.
- `fromBetterAuthSession()`: when there is no session at all.

## Things to know

- **A hook that throws fails the auth request.** If `log()` fails, the sign-in fails too. That
  is usually what you want for an audit log; catch the error if it is not.
- **Two-factor enabled or disabled** (`AuthMfaEnabled`, `AuthMfaDisabled`): `/two-factor/enable`
  may only start the setup (the code is checked later), so the path alone does not say that it
  is on. The `data` that `databaseHooks.user.update.before` receives holds `twoFactorEnabled`
  only when that update sets it, which is a better signal. No helper here covers it.
