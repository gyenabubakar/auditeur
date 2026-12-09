# What belongs in the audit log

An audit log is not an activity feed and not an error log. One question decides:

> Would someone ever need to prove that this happened, who did it, and when?

If yes, log it. If not, it is noise that makes the real entries harder to find and costs
storage, retention and review time.

## Belongs in it

- **Changes to who can do what.** A role changed, a member invited or removed, an API key made,
  given more scopes or revoked, ownership transferred.
- **Changes to how people sign in.** MFA turned on or off, SSO set up, a password changed, every
  session ended.
- **Sign-ins that failed or were blocked.** One success per session is enough; failures are the
  signal. Coalesce floods (see [coalescing](../delivery/alerts.md#coalescing)).
- **Acting as someone else.** Support or an admin working inside a customer's account: when it
  started, when it ended, and what they did meanwhile.
- **Data leaving the system.** Exports, bulk downloads, reports, an export of the audit log itself.
- **Data removed on purpose.** A workspace deleted, a person erased, an entry redacted.
- **Settings that weaken security.** A lower password policy, a wider IP allow-list, a turned-off
  check.
- **Refusals.** An action someone tried and was not allowed to do: log it with `deny()`.
- **Viewing sensitive records**, where a law or a contract asks for it, such as health records:
  use access events (`access: true`).
- **The human response to an incident.** Who took it on and when it was closed. The outage itself
  belongs in your monitoring, not here.
- **Money and contract changes made by people**, such as a refund or a plan change by staff.
  Payments made by a provider are better taken from its events (see
  [Stripe](../integrations/stripe.md) and [Polar](../integrations/polar.md)).
- **Actions an AI agent took for a person**, with that person as `onBehalfOf` (see
  [agents](../integrations/ai-agents.md)).

## Does not belong in it

- Page views and clicks, unless a rule asks for them.
- Every read of ordinary data.
- Errors, stack traces and performance data: they go to your logging and monitoring tools.
- Secrets and full request bodies. Mark fields `secret()` so they never reach the log.

The [event catalog](../catalog.md) has ready-made events for most of the list above.
