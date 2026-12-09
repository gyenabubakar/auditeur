# better-auth

`auditeur/integrations/better-auth` writes better-auth's sign-ins, failed sign-ins, sign-outs
and password changes to the audit log, with the auth events of the catalog
(`auditeur/events/auth`). It imports better-auth, an optional peer dependency: apps that do not
import this subpath never load it.

## The plugin

```ts
import { auditeur as createAuditeur } from 'auditeur';
import { auditeur, BETTER_AUTH_EVENTS } from 'auditeur/integrations/better-auth';
import { betterAuth } from 'better-auth';
import { twoFactor } from 'better-auth/plugins';
import { sveltekitCookies } from 'better-auth/svelte-kit';

export const audit = createAuditeur({
  database,
  // The four auth events the plugin writes, with your own.
  events: [...BETTER_AUTH_EVENTS, ...yourEvents],
  keys: { kek },
});

export const auth = betterAuth({
  // …
  plugins: [
    twoFactor(),
    auditeur({
      audit,
      tenantId: 'tenant_acme', // or (request) => the tenant of request.user
      transaction: (write) => db.transaction(write),
    }),
    sveltekitCookies(getRequestEvent),
  ],
});
```

Both functions are called `auditeur`; import one under another name when a file needs both.

| Option        | What it is                                                                                                                                                                                                |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `audit`       | Your Auditeur instance. Its `events` must include `BETTER_AUTH_EVENTS`.                                                                                                                                   |
| `tenantId`    | The tenant of each entry: a string, or a function of `{ user, ctx }`. `user` is the person the entry is about, or `null` for a failed sign-in with an unknown identifier; `ctx` is better-auth's request. |
| `transaction` | Opens a transaction for `auth.password_changed`. better-auth has saved the new password in its own transaction by then, so the entry gets one of its own.                                                 |

What it writes:

| better-auth request                       | Entry                                                                         |
| ----------------------------------------- | ----------------------------------------------------------------------------- |
| Sign-in or sign-up that signs the user in | `auth.login_succeeded`                                                        |
| Refused sign-in (`/sign-in/...`)          | `auth.login_failed`, with `affectedUser` when the email belongs to an account |
| Sign-out                                  | `auth.logout`, read before the session is gone                                |
| `/change-password` that worked            | `auth.password_changed`                                                       |

### Where it goes in `plugins`

better-auth runs the plugins' `after` hooks in the order they are listed. A plugin listed after
this one could still change the session: `twoFactor` deletes the session a password sign-in
made and asks for the code, and a plugin before it would log a sign-in that did not happen. So
`auditeur()` goes **after every plugin with `after` hooks, except a cookie plugin**
(`sveltekitCookies`, `nextCookies` and so on), which better-auth wants last and which only
copies cookies.

If another plugin with `after` hooks comes after it, better-auth fails to start: the first
request, and `auth.$context`, throw `AuditConfigError` and name the plugins to move. A wrong
order is never silently accepted, because it would put false sign-ins in the log.

## What each field holds

- **actor**: `{ type: 'user', user: { id, email, name } }`. The user comes from the session
  this request created, else the current session. A failed sign-in has the `anonymous` actor.
- **affectedUser** on a failed sign-in: the account whose email was tried, found with
  better-auth's own user lookup. `AuthLoginFailed` encrypts the identifier under that person's
  key, so erasing them hides it. An identifier that names no account is encrypted under the
  entry's own key, and reads as hidden.
- **origin.ip**: from better-auth's `getIP()`, which follows your `advanced.ipAddress` settings
  and trusted proxies. **origin.userAgent**: the request's `User-Agent` header.
- **Successful sign-in, `metadata`**: `method` is `password` (email, username, phone number,
  sign-up), `oauth` (social and one-tap), `magic_link` or `email_otp`; for other paths it is the
  path, such as `siwe/verify`. `mfa` is `true` when the sign-in ended with a two-factor code.
- **Failed sign-in, `metadata`**: `identifier` is the email, else the username that was tried,
  else `unknown` (as for a refused social sign-in). The password and the rest of the body are
  never read. `reason` is `invalid_credentials` for a wrong email, username or password, else
  better-auth's error code in lower case, such as `provider_not_found`.
- **Password change**: `affectedUser` is the actor (people change their own password here),
  and `metadata` is `{ reset: false }`.

The session id is not used as `requestId`: it stays the same across many requests.

## What it does not write

- **A wrong two-factor code** (`/two-factor/verify-…`): it is not on the `/sign-in/` path.
- **A password reset by email link** (`/reset-password`): there is no session to read the user
  from.
- **Two-factor enabled or disabled** (`AuthMfaEnabled`, `AuthMfaDisabled`): `/two-factor/enable`
  may only start the setup (the code is checked later), so the path alone does not say that it
  is on. The `data` that `databaseHooks.user.update.before` receives holds `twoFactorEnabled`
  only when that update sets it, which is a better signal.

Log these yourself with the helpers below if you need them.

**A hook that throws fails the auth request.** If writing the entry fails, the sign-in fails
too. That is usually what you want for an audit log.

## The helpers, for your own wiring

The plugin is built on four plain functions, exported from the same subpath. Use them to write
other events from better-auth's hooks, or to wire things your own way. Each turns better-auth's
hook context into the input of a catalog event, and returns `null` when the request is not one
it records:

| Function                               | Returns                                                              | For                   |
| -------------------------------------- | -------------------------------------------------------------------- | --------------------- |
| `loginSucceededInput(ctx, options?)`   | `{ actor, origin, metadata }` when this request signed the user in   | `AuthLoginSucceeded`  |
| `loginFailedInput(ctx, options?)`      | `{ actor, origin, metadata }` for a sign-in that better-auth refused | `AuthLoginFailed`     |
| `passwordChangedInput(ctx, options?)`  | `{ actor, affectedUser, origin, metadata }` after `/change-password` | `AuthPasswordChanged` |
| `fromBetterAuthSession(ctx, options?)` | `{ actor, origin }` for the signed-in user                           | `AuthLogout`, others  |

Pass `{ ip: getIP(ctx.headers, ctx.context.options) }` as `options`: without it, only a session
created by this request gives an IP, since an older session's stored IP is where it signed in.
`loginFailedInput()` cannot know whose account the identifier names; add `affectedUser` when
you know it, as the plugin does. `loginSucceededInput()` returns `null` unless this request
created a session and the user had none before, so enabling two-factor, which replaces the
session, is not a sign-in.
