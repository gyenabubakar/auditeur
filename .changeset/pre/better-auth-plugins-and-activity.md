---
'auditeur': minor
---

The better-auth plugin logs the `passkey`, `apiKey`, `sso`, `username` and `phoneNumber` plugins: passkeys added and removed, API keys created, changed, given new scopes and revoked, SSO providers added and removed, username and phone number changes, and sign-ins with a passkey, SSO or a phone code (`method: 'passkey'`, `'sso'`, `'phone_otp'`). New catalog events: `auth.passkey_added`, `auth.passkey_removed`, `auth.sso_disabled`, `auth.username_changed`, `auth.phone_number_changed` and `api_key.updated`. `auth.login_succeeded`, `auth.logout` and the API key events take an optional `affectedUser`, and `api_key.created` allows a `null` name.

`GET /auditeur/activity` (`auth.api.listAuditeurActivity()`, or `authClient.auditeur.activity()` with `auditeurClient()` from the new `auditeur/integrations/better-auth/client`) gives a signed-in person their own entries through the normal read path. `authorize` now gets the read's `filter`, and `readsOwnActivity(request)` allows such a read.

A sign-out now ends the session before `auth.logout` is written, so a failed audit write no longer keeps a session alive. A sign-in still waiting for its second factor is never logged as a sign-in, also with older `twoFactor` versions that leave `newSession` set. The plugin's `audit` option takes the full Auditeur instance.

The peer range is `better-auth@^1.5.0`, tested against 1.5.0, 1.5.6, 1.6.0, 1.6.35 and 1.7: `getIp` is found under either name, a failed database hook still fails the request when better-auth 1.5 or 1.6 runs it twice, and the generic OAuth callback of those versions is a sign-in.
