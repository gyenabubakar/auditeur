---
'@auditeur/postgres': minor
---

The events table has three new search columns, `call_id`, `agent_id` and `agent_name`, with indexes, so `call:`, `agent:` and `agent_name:` filters read only the rows they return. Schema version 1 is changed in place (the Drizzle schema, `0001-tables.sql` and the column history too). The adapter passes the conformance suite version 8.
