---
'auditeur': minor
'@auditeur/postgres': minor
---

`audit.health()` reports the split-storage outbox in a new `outbox` field (`pending` and `oldestPendingMs`, `null` without split storage), and warns when an entry has waited there over a minute. Adapters with an outbox implement the new `intakeHealth()`.
