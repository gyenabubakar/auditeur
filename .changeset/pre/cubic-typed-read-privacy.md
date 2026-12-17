---
'auditeur': patch
---

`audit.read.Event()` and `describe` now type fields as a reader really gets them. A field marked `pii()` or `sensitive()` is `T | Redacted` (a masked or erased value comes back as `{ $redacted }`). `audit.read.Event()` types a `secret()` field as a `MaskedSecret`; `describe` does not get `secret()` fields at all. Check with `isRedacted()` before using a `pii()` or `sensitive()` field as text. This works for nested paths such as `metadata.owner.email`.
