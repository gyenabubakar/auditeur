---
'auditeur': patch
---

`toolCallInput({ result })` takes the result of the MCP SDK's `client.callTool()` as it is, with `exactOptionalPropertyTypes` on too. The `{ toolResult }` shape of servers older than MCP revision 2024-11-05 reads as `succeeded`.
