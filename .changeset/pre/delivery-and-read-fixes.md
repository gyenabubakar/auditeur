---
'auditeur': patch
---

The default `admin-granted` alert also fires when a role field holds several roles, such as `member,admin`. Streams are sent ten at a time, so one destination that hangs no longer delays the streams of other tenants, and an alert that fails is tried again later and later, as streams are, and not on every run. A cursor that is not a valid time and ID is refused with `AuditValidationError`, not a database error. An email in any filter key (`target:ada@example.com`, not only `actor` and `affected_user`) is stored as a keyed hash in the `audit_log.viewed` and `audit_log.exported` entries.
