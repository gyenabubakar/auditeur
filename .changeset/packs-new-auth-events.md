---
'auditeur': minor
---

The compliance packs expect the newer auth and API key events. SOC 2: CC6.1 adds `auth.sso_updated`, `auth.sso_disabled`, `auth.passkey_added`, `auth.passkey_removed`, `auth.username_changed` and `auth.phone_number_changed`; CC6.2 adds `api_key.updated` (with a new question) and `api_key.expired`; CC7.1 adds `auth.sso_updated` and `auth.sso_disabled`. ISO 27001: A.5.16 adds `auth.username_changed` and `auth.phone_number_changed` (with a new question); A.5.17 adds the passkey events and `api_key.updated`; A.8.5 adds `auth.sso_enabled` and `auth.sso_disabled`. HIPAA: 164.312(d) adds the passkey and SSO events; 164.308(a)(3)(ii)(C) adds `api_key.expired`; 164.308(a)(4)(ii)(C) adds `api_key.updated`. GDPR: Art. 32 adds `auth.sso_disabled`. The questions that cover them say so, in every language. An app that uses these packs must register these events, as it already does with the whole `auditeur/events/auth` and `auditeur/events/api-keys` modules.
