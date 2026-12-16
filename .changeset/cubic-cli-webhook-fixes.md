---
'auditeur': patch
---

`verifyWebhookSignature()` returns false when `toleranceSeconds` is not a finite number or when `now` is an invalid date. Before, `NaN` or an invalid date skipped the age check, and `Infinity` accepted any age. `auditeur verify --anchor s3://…` sends `AWS_SESSION_TOKEN` when it is set, so assumed-role and SSO credentials work. `--config` takes a path as it is, so a path with `#` or `?`, or a Windows drive path, loads.
