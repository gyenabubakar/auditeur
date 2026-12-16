---
'auditeur': minor
---

The better-auth plugin logs a renamed passkey (`auth.passkey_renamed`, both names encrypted as personal data), a changed SSO provider (`auth.sso_updated`: issuer, domains and whether they are verified, and `configChanged` instead of the secret OIDC or SAML settings), a verified SSO domain (`auth.sso_domain_verified`), and each expired API key that better-auth removes through its database adapter (`api_key.expired`, with better-auth as the actor). better-auth removes expired keys with no hook, so the plugin watches the adapter for them. An expired key removed only from better-auth's secondary storage is not logged. A key a person deletes stays `api_key.revoked` only. `betterAuthEvents()` includes the four new catalog events.
