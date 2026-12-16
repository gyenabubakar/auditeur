# Events

Full guide: [the event catalog](https://auditeur.gyen.dev/docs/getting-started/catalog/).

## The catalog

Ready-made events, with schemas, privacy markers, and labels and descriptions in 12 languages.
The action name is the export name in snake case: `ApiKeyUsedDenied` is `api_key.used_denied`.

| Import                          | Events                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `auditeur/events/auth`          | `AuthLoginSucceeded`, `AuthLoginFailed`, `AuthLoginBlocked`, `AuthLogout`, `AuthMfaEnabled`, `AuthMfaDisabled`, `AuthMfaBackupCodesRegenerated`, `AuthPasswordChanged`, `AuthSessionsRevoked`, `AuthEmailChanged`, `AuthAccountLinked`, `AuthAccountUnlinked`, `AuthUserCreated`, `AuthUserDeleted`, `AuthSsoEnabled`, `AuthSsoUpdated`, `AuthSsoDomainVerified`, `AuthSsoDisabled`, `AuthPasskeyAdded`, `AuthPasskeyRenamed`, `AuthPasskeyRemoved`, `AuthUsernameChanged`, `AuthPhoneNumberChanged` |
| `auditeur/events/users`         | `UserRoleUpdated`, `UserBanned`, `UserUnbanned`                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `auditeur/events/members`       | `MemberInvited`, `MemberInvitationRejected`, `MemberInvitationCanceled`, `MemberJoined`, `MemberRoleUpdated`, `MemberRemoved`, `MemberSupportNoteAdded`                                                                                                                                                                                                                                                                                                                                              |
| `auditeur/events/teams`         | `TeamCreated`, `TeamUpdated`, `TeamDeleted`, `TeamMemberAdded`, `TeamMemberRemoved`                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `auditeur/events/roles`         | `RoleCreated`, `RoleUpdated`, `RoleDeleted`                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `auditeur/events/api-keys`      | `ApiKeyCreated`, `ApiKeyUpdated`, `ApiKeyScopesUpdated`, `ApiKeyRevoked`, `ApiKeyExpired`, `ApiKeyUsedDenied`                                                                                                                                                                                                                                                                                                                                                                                        |
| `auditeur/events/impersonation` | `ImpersonationStarted`, `ImpersonationEnded`                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `auditeur/events/workspace`     | `WorkspaceCreated`, `WorkspaceRenamed`, `WorkspaceOwnerTransferred`, `WorkspaceSettingsUpdated`, `WorkspaceDeleted`                                                                                                                                                                                                                                                                                                                                                                                  |
| `auditeur/events/data`          | `DataExported`, `DataImported`                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `auditeur/events/agents`        | `AgentToolCalled`, `AgentToolRead`, `AgentConnected`, `AgentDisconnected`, `AgentScopesUpdated`, `AgentToolsUpdated`                                                                                                                                                                                                                                                                                                                                                                                 |
| `auditeur/events/incident`      | `IncidentAcknowledged`, `IncidentResolved`                                                                                                                                                                                                                                                                                                                                                                                                                                                           |

An event's inputs (its `target`, `affectedUser`, `changes` and `metadata`) are in its type:
hover it, or read its definition in `node_modules/auditeur`. The type checker refuses a missing
or wrong field.

Add each event the app writes to `events` of `auditeur()`, keyed by the name you call it with:
`events: { MemberRoleUpdated, MemberRemoved }`. A whole catalog file can be spread:
`import * as members from 'auditeur/events/members'`, then `events: { ...members }`. The
instance then has `audit.log.MemberRoleUpdated()`, `audit.deny.MemberRoleUpdated()`,
`audit.stage.MemberRoleUpdated()` and `audit.read.MemberRoleUpdated()` (that event's entries,
typed; `audit.query()` reads every event).

## Defining an event

When no catalog event fits, define one with any [Standard Schema](https://standardschema.dev)
library the app already uses (zod, valibot, arktype):

```ts
import { d, defineEvent, pii, sensitive } from 'auditeur';
import { z } from 'zod';

export const PlanChanged = defineEvent('billing.plan_changed', {
  target: 'subscription',
  changes: z.object({ plan: z.string(), seats: z.number() }),
  metadata: z.object({ billingEmail: z.string(), note: z.string().optional() }),
  privacy: {
    'metadata.billingEmail': pii('actor'),
    'metadata.note': sensitive(),
  },
  label: { en: 'Plan changed' },
  describe: { en: (e) => d`${e.actor} changed the plan of ${e.target}` },
});
```

- **The action** is `area.verb_past`, lowercase, with at least one dot: `billing.plan_changed`.
- **`target`** names the type of thing acted on. Set `targetIsPerson: true` when it is a person,
  so its name is encrypted under their key.
- **`affectedUser`**: `'required'` or `'optional'` when the event is about a person other than
  the actor.
- **`changes`** holds the fields that changed, logged as `{ before, after }`. zod and arktype
  schemas let a side hold only the changed fields. With valibot, wrap the schema with
  `toStandardJsonSchema()` from `@valibot/to-json-schema`, or pass whole records.
- **`standalone: true`** for an event with no write of its own, such as a refused attempt; its
  `audit.log.Event()` then needs no `tx`.
- **`label`** and **`describe`** are what a reader sees. Build sentences with the `d` tag, so the
  actor and target stay parts a UI can link.

## Privacy markers

Map a path under `changes.` or `metadata.` to one marker:

| Marker                                       | For                                                                               |
| -------------------------------------------- | --------------------------------------------------------------------------------- |
| `pii('actor' \| 'affectedUser' \| 'target')` | data about that person; unreadable everywhere once they are erased                |
| `sensitive()`                                | free text an admin may need to redact entry by entry                              |
| `secret()`                                   | tokens and passwords; never stored (`{ mask: 'fingerprint' }` keeps a keyed hash) |

The actor's, target's and affected user's names and emails are handled already. Mark the
personal data you add in `changes` and `metadata`.

## Changing a catalog event

`extend()` changes only the label, the description or the retention tier, and keeps the action
name, so the default alerts and compliance packs still find it:

```ts
export const RoleUpdated = MemberRoleUpdated.extend({ tier: 'critical' });
```

A `tier` must be listed in `retention.tiers` of `auditeur()`. To change fields, copy the event
into the app instead.

## Integrations

- **better-auth** (1.5 or later): the plugin from `auditeur/integrations/better-auth` logs
  sign-ins, sign-ups, password and email changes, sessions and linked accounts, and the events of
  the two-factor, admin, organization, passkey, API key, SSO, username and phone number plugins.
  Spread `betterAuthEvents(plugins)` into `events`. `GET /auditeur/activity` (and
  `auditeurClient()` from `auditeur/integrations/better-auth/client`) gives a signed-in person their
  own entries through `authorize`; allow it with `readsOwnActivity(request)`. The entry is written
  after better-auth commits, never in its transaction. See
  [better-auth](https://auditeur.gyen.dev/docs/integrations/better-auth/).
- **Stripe** and **Polar**: `fromStripeEvent(event)` and `fromPolarEvent(event, { id })` turn a
  webhook event into `audit.log.Event()` input. See
  [Stripe](https://auditeur.gyen.dev/docs/integrations/stripe/) and
  [Polar](https://auditeur.gyen.dev/docs/integrations/polar/).
- **AI agents and MCP**: put the agent in the context, `audit.context.run({ agent: { id, name,
verified, onBehalfOf }, ... })`. While it is set, an entry written as the user the agent acts for
  is stored as the agent acting for that user. Add the events of `auditeur/events/agents` to `events` (`import * as agents from 'auditeur/events/agents'`, then `events: { ...agents }`).
  - `auditMcpServer(audit, server)` and `auditMcpClient(audit, client)` from `auditeur/integrations/mcp` log
    each tool call (`agent.tool_called`, or `agent.tool_read` for a `readOnlyHint` tool) for the
    MCP SDK v1 and v2. Call `auditMcpServer()` before you register tools. Entries written during
    a call carry its `callId`: find them with `call:<id>`; find an agent with `agent:<id>` (its name: `agent_name:<name>`, a claim of the client).
  - `auditTools(audit, tools)` and `auditApprovals(audit, result, { by, at })` from `auditeur/integrations/ai-sdk`;
    `auditToolOptions(audit, options)` from `auditeur/integrations/openai-agents`. For Mastra and
    LangGraph, wrap the tool's function with `auditToolCall(audit, call, run)`.
  - `denyToolCall(reason)` (inside the tool's own `catch`) and `agentDenied(audit, { reason, request })`
    (before any tool) log a refusal. Argument values are never stored unless named in `keep`.
  - Limits: the context does not cross into a Durable Object or stdio (pass `context` to
    `auditMcpServer()`); without AsyncLocalStorage only `audit.bind({ agent })` works; no SDK
    records who approved, so the app passes `by` and `at`.
    See [AI agents](https://auditeur.gyen.dev/docs/ai-agents/).
