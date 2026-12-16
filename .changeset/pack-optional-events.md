---
'auditeur': minor
---

A control in a compliance pack has a new `optional` list: events that count only when the app uses the feature behind them. They are not required at startup, so an app without agents, SSO, passkeys, a username or phone number, API keys or impersonation starts with the built-in packs. A name in `optional` must be registered or be in the catalog, so a typo fails, and a control with no `events` needs at least one registered `optional` event when its `optional` list is not empty. Evidence questions may use them. The agent, SSO, passkey, username, phone number, API key and impersonation events of the four packs are optional. The incident events (`incident.acknowledged`, `incident.resolved`) stay required where a control is about incident response. `coverage()` reports an optional event that is registered but never written as a warning, and a required one as an error.
