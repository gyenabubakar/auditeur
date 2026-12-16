---
'auditeur': minor
'@auditeur/postgres': minor
---

Retention: an entry whose event names no tier now stores `retention.default` when it is logged, not `null`, so a later change of the default, or a purge job with another default, does not move it. `purge()` and `retentionReport()` list entries stored under tiers that `retention.tiers` does not list in a new `unknownTiers` field, as no purge deletes them. `npx auditeur purge` and `npx auditeur retention` print a line for each such tier and exit with code 1.
