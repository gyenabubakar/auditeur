# The event catalog

Auditeur ships ready-made events for what most SaaS apps log: sign-ins and accounts, members,
teams and roles, API keys, impersonation, workspaces, bulk data and incident response. Each one is a plain `defineEvent()`
with a schema, privacy markers, and a label and a description in English, German, French,
Spanish, Brazilian Portuguese (`pt-BR`), Japanese, Simplified Chinese (`zh-CN`), Italian, Dutch,
Korean, Arabic and Hebrew.

```ts
import { auditeur, diff } from 'auditeur';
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

## Use it, extend it or copy it

Use the events as they are, or `extend()` one to change its label, its description or its
retention tier:

```ts
import { d } from 'auditeur';
import { MemberRoleUpdated } from 'auditeur/events/members';

export const RoleUpdated = MemberRoleUpdated.extend({
  tier: 'critical',
  label: { en: 'Access changed', sw: 'Ufikiaji umebadilishwa' },
  describe: {
    // `base` is the catalog's sentence in that language: build on it, or ignore it.
    en: (e, base) => d`${base} (was ${e.changes?.before?.role})`,
  },
});
```

- Labels and descriptions merge per language: yours wins where both have one, and the
  catalog's other languages stay. A language only you have gets the English `base`.
- The extension keeps the action name, the schemas and the privacy markers, so entries
  already stored mean the same thing, and the alerts and compliance packs still find it.
  `extend()` refuses anything else; to change fields, copy the event instead.
- Register it in `events`, in place of the original or beside it (as in
  `[...betterAuthEvents(plugins), RoleUpdated]`): the extension wins. Code that logs the
  original, such as the better-auth integration, writes through your extension, with its tier.
- You can extend an extension. Auditeur's own `audit_log.*` events cannot be extended.

To change anything else, copy the event into your app: swap the schema for zod or arktype, add
fields, rename it. A copy is your own event; keep its action name if you want the default
alerts and compliance packs to find it.

The catalog sets no retention `tier`. A tier must be listed in your `retention.tiers`, or
startup fails, so the catalog cannot choose names for you. To put an event in a tier, extend it
with `tier: 'critical'` (or your own name). See [retention](privacy/retention.md).

The schemas use [valibot](https://valibot.dev), which core depends on. `v.object()` keeps only
the fields it declares, so a column passed by mistake is never stored.

Any library that implements [Standard Schema](https://standardschema.dev) works for your own
events. To log only the fields that changed (`before: { seats: 10 }, after: { seats: 12 }`
against a schema with more fields), Auditeur must know which fields the schema declares. It
reads them from the schema's
[Standard JSON Schema](https://standardschema.dev/json-schema), which zod and arktype provide
themselves; for valibot, wrap the schema with `toStandardJsonSchema()` from
`@valibot/to-json-schema`. Or make the schema partial (`v.partial()`, `.partial()`), or pass
whole records. Otherwise a side that leaves fields out is refused.

## The modules

| Import                          | Events                                                                                                                                                                                                                                                                                                                |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `auditeur/events/auth`          | `AuthLoginSucceeded`, `AuthLoginFailed`, `AuthLoginBlocked`, `AuthLogout`, `AuthMfaEnabled`, `AuthMfaDisabled`, `AuthMfaBackupCodesRegenerated`, `AuthPasswordChanged`, `AuthSessionsRevoked`, `AuthEmailChanged`, `AuthAccountLinked`, `AuthAccountUnlinked`, `AuthUserCreated`, `AuthUserDeleted`, `AuthSsoEnabled` |
| `auditeur/events/users`         | `UserRoleUpdated`, `UserBanned`, `UserUnbanned`                                                                                                                                                                                                                                                                       |
| `auditeur/events/members`       | `MemberInvited`, `MemberInvitationRejected`, `MemberInvitationCanceled`, `MemberJoined`, `MemberRoleUpdated`, `MemberRemoved`, `MemberSupportNoteAdded`                                                                                                                                                               |
| `auditeur/events/teams`         | `TeamCreated`, `TeamUpdated`, `TeamDeleted`, `TeamMemberAdded`, `TeamMemberRemoved`                                                                                                                                                                                                                                   |
| `auditeur/events/roles`         | `RoleCreated`, `RoleUpdated`, `RoleDeleted`                                                                                                                                                                                                                                                                           |
| `auditeur/events/api-keys`      | `ApiKeyCreated`, `ApiKeyScopesUpdated`, `ApiKeyRevoked`, `ApiKeyUsedDenied`                                                                                                                                                                                                                                           |
| `auditeur/events/impersonation` | `ImpersonationStarted`, `ImpersonationEnded`                                                                                                                                                                                                                                                                          |
| `auditeur/events/workspace`     | `WorkspaceCreated`, `WorkspaceRenamed`, `WorkspaceOwnerTransferred`, `WorkspaceSettingsUpdated`, `WorkspaceDeleted`                                                                                                                                                                                                   |
| `auditeur/events/data`          | `DataExported`, `DataImported`, and the built-in `DataErased`, `DataRedacted`                                                                                                                                                                                                                                         |
| `auditeur/events/incident`      | `IncidentAcknowledged`, `IncidentResolved`                                                                                                                                                                                                                                                                            |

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
- `user_created`, `user_deleted`, `email_changed`, `account_linked`, `account_unlinked` and
  `mfa_backup_codes_regenerated` are changes to an account: they need `tx`. Both emails of
  `email_changed` are `pii`. `account_linked` names the provider (`github`), never its tokens.

### users

An app-wide account, changed by an administrator. `user.role_updated` is the account's own role,
not its role in one workspace (that is `member.role_updated`), and feeds the `admin-granted`
alert the same way. `user.banned` keeps its free-text reason as `sensitive()`, and `expiresAt`
when the ban ends.

### members

The member is the target (`targetIsPerson`) and the affected user, so their name and email are
under their own key. `role` is a plain string: every app has its own roles.
`member.invited` and `member.invitation_canceled` target the invitation; the invitee's email is
`pii`. `member.invitation_rejected` is logged with the invitee as the actor.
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
affected user is the subject. The reason is optional, since not every tool asks for one, and
`sensitive()`.

### workspace, teams and roles

The target is the workspace, the team or the role. `workspace.settings_updated` and
`team.updated` take any object, since every app has its own fields, and mark nothing: copy them
and declare your fields, with a marker on any that hold personal data or secrets.
`role.created` and `role.updated` are for roles a workspace defines itself; `permission` maps a
resource to the actions the role allows, such as `{ project: ['read', 'update'] }`.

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

| Rule                    | Fires on                                                                                     |
| ----------------------- | -------------------------------------------------------------------------------------------- |
| `admin-granted`         | `member.role_updated` or `user.role_updated` when `changes.after.role` is `admin` or `owner` |
| `mfa-disabled`          | `auth.mfa_disabled`                                                                          |
| `api-key-scope-widened` | `api_key.scopes_updated` when `after.scopes` has a scope `before` lacks                      |
| `impersonation-used`    | any entry with an impersonation actor, so `impersonation.started` and everything after it    |
| `audit-log-exported`    | `audit_log.exported` (written by auditeur)                                                   |

If you copy one of these events, keep its action name and field names, or write your own rule.
