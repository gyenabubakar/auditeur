# better-auth

`auditeur/integrations/better-auth` is a better-auth plugin that writes what happens in
better-auth to the audit log: sign-ups, sign-ins, sign-outs, password and email changes, ended
sessions, linked accounts, and, when you use them, better-auth's two-factor, admin and
organization plugins. It writes the events of the catalog (`auditeur/events/auth` and the
others below). It imports better-auth, an optional peer dependency: apps that do not import
this subpath never load it.

## The plugin

```ts
import { auditeur as createAuditeur } from 'auditeur';
import { auditeur, betterAuthEvents } from 'auditeur/integrations/better-auth';
import { betterAuth } from 'better-auth';
import { organization, twoFactor } from 'better-auth/plugins';
import { sveltekitCookies } from 'better-auth/svelte-kit';
import { getRequestEvent } from '$app/server';

// One list, given to both: better-auth runs these plugins, and Auditeur gets their events.
const plugins = [twoFactor(), organization()];

export const audit = createAuditeur({
  database,
  events: [...betterAuthEvents(plugins), ...yourEvents],
  keys: { kek },
});

export const auth = betterAuth({
  // …
  plugins: [
    ...plugins,
    auditeur({
      audit,
      // With the organization plugin, each organization is a tenant.
      tenantId: (request) => request.organizationId ?? 'tenant_acme',
      transaction: (write) => db.transaction(write),
    }),
    sveltekitCookies(getRequestEvent),
  ],
});
```

Both functions are called `auditeur`; import one under another name when a file needs both.

| Option        | What it is                                                                                                                                                                             |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `audit`       | Your Auditeur instance. Its `events` must include `betterAuthEvents(plugins)`.                                                                                                         |
| `tenantId`    | The tenant of each entry: a string, or a function of `{ user, organizationId, ctx }`. See [Tenants](#tenants).                                                                         |
| `transaction` | Opens a transaction for the entries that need one, such as `auth.password_changed`. better-auth has saved its change in its own transaction by then, so the entry gets one of its own. |

`betterAuthEvents(plugins)` returns the 10 core events, plus the events of each better-auth
plugin in `plugins` that this one logs. The plugin reads the same list when better-auth starts,
and writes each group only when its plugin is there.

### Tenants

`tenantId` gets:

- `user`: the person the entry is about, or `null` for a failed sign-in with an identifier that
  names no account.
- `organizationId`: the organization of an organization, team or role entry; `null` for the rest.
- `ctx`: better-auth's request, or `null` for a change made outside one.

With the organization plugin, return `organizationId` when it is set, so each organization's
entries go to its own tenant: its admins can then read and export its log, and only its log.
Sign-ins and the other account entries have no organization: give them the tenant you keep for
people, such as the user's own or one for the whole app.

### Where it goes in `plugins`

better-auth runs the plugins' `after` hooks in the order they are listed. A plugin listed after
this one could still change the session: `twoFactor` deletes the session a password sign-in
made and asks for the code, and a plugin before it would log a sign-in that did not happen. So
`auditeur()` goes **after every plugin with `after` hooks, except a cookie plugin**
(`sveltekitCookies`, `nextCookies` and so on), which better-auth wants last and which only
copies cookies.

### Errors when better-auth starts

The first request, and `auth.$context`, throw `AuditConfigError` when:

- another plugin with `after` hooks comes after this one. The message names the plugins to move.
  A wrong order is never silently accepted, because it would put false sign-ins in the log.
- the Auditeur instance lacks an event this plugin would write, such as `auth.mfa_enabled`
  because `twoFactor()` is in better-auth's plugins but not in the list given to
  `betterAuthEvents()`.

## What it writes

### Always

| better-auth                                                     | Entry                                                                                  |
| --------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| A user is created (sign-up, OAuth, admin)                       | `auth.user_created`                                                                    |
| A sign-in, or a sign-up that signs the user in                  | `auth.login_succeeded`                                                                 |
| A refused sign-in, or a refused OAuth callback                  | `auth.login_failed`, with `affectedUser` when the email belongs to an account          |
| Sign-out                                                        | `auth.logout`, read before the session is gone                                         |
| `/change-password`, `/reset-password`                           | `auth.password_changed`, then `auth.sessions_revoked` when it ended the other sessions |
| A first password set on an account (`/set-password`)            | `auth.password_changed`                                                                |
| `/revoke-session`, `/revoke-sessions`, `/revoke-other-sessions` | `auth.sessions_revoked`                                                                |
| The email changes, at once or by the link                       | `auth.email_changed`, with the old and new address                                     |
| An OAuth account is linked, or unlinked                         | `auth.account_linked`, `auth.account_unlinked`                                         |
| `/delete-user`, or the link that confirms it                    | `auth.user_deleted`                                                                    |

Switching between signed-in accounts (`/multi-session/set-active`) is not a sign-in.

### With `twoFactor()`

| better-auth                                                                            | Entry                                                          |
| -------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| Two-factor turns on: the first good code, or `/enable` with `skipVerificationOnEnable` | `auth.mfa_enabled`                                             |
| `/two-factor/disable`                                                                  | `auth.mfa_disabled`                                            |
| `/two-factor/generate-backup-codes`                                                    | `auth.mfa_backup_codes_regenerated` (the codes are never read) |
| A wrong code at sign-in                                                                | `auth.login_failed`, reason `mfa_failed`                       |
| Too many wrong codes at sign-in                                                        | `auth.login_blocked`, reason `account_locked`                  |
| The right code at sign-in                                                              | `auth.login_succeeded`, with `mfa: true`                       |

`/two-factor/enable` alone writes nothing when better-auth still waits for the first code: until
then, two-factor is set up but not on.

### With `admin()`

| better-auth                                      | Entry                                                     |
| ------------------------------------------------ | --------------------------------------------------------- |
| `/admin/set-role`                                | `user.role_updated`, with the old and new role            |
| `/admin/ban-user`, `/admin/unban-user`           | `user.banned` (reason and end), `user.unbanned`           |
| A ban that ended, lifted at the next sign-in     | `user.unbanned`, by the `better-auth` system actor        |
| `/admin/impersonate-user`, `/stop-impersonating` | `impersonation.started`, `impersonation.ended`            |
| `/admin/set-user-password`                       | `auth.password_changed`                                   |
| `/admin/revoke-user-session(s)`                  | `auth.sessions_revoked`, reason `admin`                   |
| `/admin/create-user`, `/admin/remove-user`       | `auth.user_created` (method `admin`), `auth.user_deleted` |

While an admin acts as someone, every entry has the impersonation actor: the admin is the
operator and the person is the subject.

### With `organization()`

| better-auth                                | Entry                                                                       |
| ------------------------------------------ | --------------------------------------------------------------------------- |
| `/organization/create`, `/delete`          | `workspace.created`, `workspace.deleted`                                    |
| `/organization/update`                     | `workspace.renamed` for the name, `workspace.settings_updated` for the rest |
| `/invite-member`                           | `member.invited`                                                            |
| `/accept-invitation`                       | `member.joined`                                                             |
| `/reject-invitation`, `/cancel-invitation` | `member.invitation_rejected`, `member.invitation_canceled`                  |
| `/update-member-role`                      | `member.role_updated`, with the old and new role                            |
| `/remove-member`, `/leave`                 | `member.removed` (`reason: 'left'` for `/leave`)                            |

With `teams: { enabled: true }`, it also writes `team.created`, `team.updated`, `team.deleted`,
`team.member_added` and `team.member_removed`. With `dynamicAccessControl: { enabled: true }`, it
writes `role.created`, `role.updated` and `role.deleted` for the roles an organization defines.

## What each field holds

- **actor**: `{ type: 'user', user: { id, email, name } }`. The user comes from the session
  this request created, else the current session. A failed sign-in has the `anonymous` actor;
  a change better-auth makes with no one signed in has `{ type: 'system', name: 'better-auth' }`.
- **affectedUser**: the person the entry is about. On a failed sign-in, the account whose email
  was tried, found with better-auth's own user lookup. `AuthLoginFailed` encrypts the identifier
  under that person's key, so erasing them hides it. An identifier that names no account is
  encrypted under the entry's own key, and reads as hidden.
- **origin.ip**: from better-auth's `getIP()`, which follows your `advanced.ipAddress` settings
  and trusted proxies. **origin.userAgent**: the request's `User-Agent` header.
- **Sign-in, `metadata`**: `method` is `password` (email, username, phone number, sign-up),
  `oauth` (social and one-tap), `magic_link`, `email_otp`, `phone_otp`, `email_link`,
  `anonymous`, `siwe` or `one_time_token`; for other paths it is the path. `mfa` is `true` when
  the sign-in ended with a two-factor code.
- **Failed sign-in, `metadata`**: `identifier` is the email, else the username that was tried,
  else `unknown` (as for a refused social sign-in). The password and the rest of the body are
  never read. `reason` is `invalid_credentials` for a wrong email, username or password, else
  better-auth's error code in lower case, such as `provider_not_found` or `access_denied`.

The session id is not used as `requestId`: it stays the same across many requests.

## What it does not write

- **Rate limits and captcha refusals**: better-auth refuses these before any endpoint runs.
- **Changes made on the server with no request**, such as `auth.api.addMember()` or a direct
  `internalAdapter` call: the organization plugin's own tables have no database hooks.
- **Passkeys, API keys, SSO and other plugins**: write their events yourself with the helpers
  below.

**A hook that throws fails the auth request.** If writing the entry fails, the request fails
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
