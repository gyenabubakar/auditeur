---
'auditeur': patch
---

`Event.query()` and `describe` now type fields as a reader really gets them. A field marked `pii()` or `sensitive()` is `T | Redacted` (a masked or erased value comes back as `{ $redacted }`), and a `secret()` field is a `MaskedSecret`. Check with `isRedacted()` before using such a field as text. This works for nested paths such as `metadata.owner.email`.
