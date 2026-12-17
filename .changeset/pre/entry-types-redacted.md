---
'auditeur': minor
---

`AuditEntry` now says that an erased value reads as `{ $redacted: 'erased' }`: its `actor`, `target`, `affectedUser` and `origin` are `ActorView`, `TargetView`, `UserView` and `OriginView`, whose names, emails, IP and user agent are `Hidden<string | null>`. This is what `log()` returns for a repeated idempotency key, and what `createTestAudit().entries()` and `expectLogged()` return. Check such a value with `isRedacted()` before you use it as text. `Redacted`, `Hidden` and the view types are now defined next to `AuditEntry`; they are still exported from `auditeur`.
