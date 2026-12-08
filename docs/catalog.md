# The event catalog

Auditeur ships ready-made events for what most SaaS apps log: sign-ins, members, API keys,
impersonation, workspaces, bulk data and incident response. Each one is a plain `defineEvent()`
with a schema, privacy markers and a description in English, German and French.

```ts
import { auditeur } from 'auditeur';
import { AuthLoginFailed, AuthMfaDisabled } from 'auditeur/events/auth';
import { MemberRoleUpdated } from 'auditeur/events/members';

const audit = auditeur({
  database,
  events: [AuthLoginFailed, AuthMfaDisabled, MemberRoleUpdated /* , your own events */],
  keys,
});

await MemberRoleUpdated.log({
  tx,
  target: { id: member.id, name: member.name },
  affectedUser: { id: member.id, email: member.email, name: member.name },
  changes: diff({ role: 'viewer' }, { role: 'admin' }),
});
```

## Use it or copy it

The events are just files. Use them as they are, or copy one into your app and change it: swap
the schema for zod or valibot, add fields, add a `tier`, rename it. A copy is your own event;
keep its action name if you want the default alerts and compliance packs to find it.

The catalog sets no retention `tier`. A tier must be listed in your `retention.tiers`, or
startup fails, so the catalog cannot choose names for you. To put an event in a tier, copy it
and add `tier: 'critical'` (or your own name). See [retention](privacy/retention.md).

The schemas use a small built-in helper, since core has no schema library. It keeps only the
fields it declares, so a column passed by mistake is never stored.

## The modules

| Import                          | Events                                                                                                                                                                         |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `auditeur/events/auth`          | `AuthLoginSucceeded`, `AuthLoginFailed`, `AuthLoginBlocked`, `AuthLogout`, `AuthMfaEnabled`, `AuthMfaDisabled`, `AuthPasswordChanged`, `AuthSessionsRevoked`, `AuthSsoEnabled` |
| `auditeur/events/members`       | `MemberInvited`, `MemberJoined`, `MemberRoleUpdated`, `MemberRemoved`, `MemberSupportNoteAdded`                                                                                |
| `auditeur/events/api-keys`      | `ApiKeyCreated`, `ApiKeyScopesUpdated`, `ApiKeyRevoked`, `ApiKeyUsedDenied`                                                                                                    |
| `auditeur/events/impersonation` | `ImpersonationStarted`, `ImpersonationEnded`                                                                                                                                   |
| `auditeur/events/workspace`     | `WorkspaceCreated`, `WorkspaceRenamed`, `WorkspaceOwnerTransferred`, `WorkspaceSettingsUpdated`, `WorkspaceDeleted`                                                            |
| `auditeur/events/data`          | `DataExported`, `DataImported`, and the built-in `DataErased`, `DataRedacted`                                                                                                  |
| `auditeur/events/incident`      | `IncidentAcknowledged`, `IncidentResolved`                                                                                                                                     |

The action name is the export name in snake case: `AuthLoginFailed` is `auth.login_failed`,
`ApiKeyUsedDenied` is `api_key.used_denied`.

### auth

- Logins, logouts, blocks and `sessions_revoked` are `standalone`: they often run inside an auth
  library, with no transaction of yours. MFA and password changes need `tx`.
- `login_failed` and `login_blocked`: the actor is usually `anonymous`. The identifier that was
  typed is `pii`. Pass `affectedUser` when it belongs to an account, so erasing that person hides
  it; otherwise it is kept under the entry's own key, like a `sensitive()` value.
- `login_failed` coalesces: past 5 entries with the same IP and identifier in 10 minutes, only a
  count is kept (see [coalescing](delivery/alerts.md#coalescing)). A new identifier or IP is
  always written, so an attack that tries many accounts keeps one entry per account. Copy the
  event without `coalesce` to keep every try.
- `password_changed` never holds the password. `metadata.reset` says if a reset link was used.
- `sso_enabled`: the target is the SSO connection, named after its provider (`Okta`).

### members

The member is the target (`targetIsPerson`) and the affected user, so their name and email are
under their own key. `role` is a plain string: every app has its own roles.
`member.invited` targets the invitation; the invitee's email is `pii`.
`member.support_note_added` keeps the note as `sensitive()`: masked for most readers, and it
can be redacted entry by entry.

### api-keys

The key is never stored. `api_key.created` takes it as `metadata.token` only to keep a keyed
fingerprint (`secret({ mask: 'fingerprint' })`), so a leaked key can be matched to the entry
that made it. `api_key.used_denied` is logged with the key as the actor; it coalesces by key and
scope, past 3 in an hour, since a script that keeps calling something it may not call says
nothing more with each try.

### impersonation

Log both events with the impersonation actor,
`{ type: 'impersonation', operator, subject }`, like everything done during the session. The
affected user is the subject. The reason is `sensitive()`.

### workspace

The target is the workspace. `workspace.settings_updated` takes any object, since every app has
its own settings, and marks nothing: copy it and declare your settings, with a marker on any
that hold personal data or secrets.

### data

`data.exported` and `data.imported` are yours; pass `affectedUser` to `data.exported` when it is
one person's data. `data.erased` and `data.redacted` are written by `audit.erase()` and
`audit.redact()` and are always registered: they are here only so one import lists the group.
An export of the audit log itself is `audit_log.exported`, also written by auditeur.

### incident

Log the human response, not the outage: who took the incident on (`acknowledged`) and who
closed it (`resolved`). Both are `standalone`, for incident-tool webhooks. The note is
`sensitive()`.

## The default alerts

[`defaultAlerts()`](delivery/alerts.md) is written for these events:

| Rule                    | Fires on                                                                                  |
| ----------------------- | ----------------------------------------------------------------------------------------- |
| `admin-granted`         | `member.role_updated` when `changes.after.role` is `admin` or `owner`                     |
| `mfa-disabled`          | `auth.mfa_disabled`                                                                       |
| `api-key-scope-widened` | `api_key.scopes_updated` when `after.scopes` has a scope `before` lacks                   |
| `impersonation-used`    | any entry with an impersonation actor, so `impersonation.started` and everything after it |
| `audit-log-exported`    | `audit_log.exported` (written by auditeur)                                                |

If you copy one of these events, keep its action name and field names, or write your own rule.
