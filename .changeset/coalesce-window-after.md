---
'auditeur': minor
'@auditeur/postgres': minor
---

A coalescing window keeps the event's `after` from when it opens (new `after` column in `auditeur_coalesce`), so a delivery worker that does not know the event writes the right `written` and `heldBack` counts in the summary, not `written: 0`.
