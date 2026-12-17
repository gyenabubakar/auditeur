---
'auditeur': patch
'@auditeur/postgres': patch
---

A coalescing window that was counted again after the delivery worker read it is no longer closed with a summary that is too low: the window stays, and the next run writes the summary with the full count. `audit.health()` now returns the table problems of the database instead of throwing when the tables are missing or damaged. While there are problems, it skips the checks that read the tables: `outbox` is `null`, and `anchors` and `streams` are empty.
