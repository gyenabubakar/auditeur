---
'auditeur': minor
---

AI agents and MCP are audited end to end. Put the agent in the context (`audit.context.run({ agent: { id, name, verified, onBehalfOf } }, fn)`, or `audit.bind({ agent })`): an entry written as the user `agent.onBehalfOf` is then stored as the agent acting for that user, and any other user is left alone. The `agent` actor now has an `id` and `verified` (the stored entry has them too). Every entry written during a tool call carries its call id in the new `callId` field, and `call:`, `agent:` (the agent's id) and `agent_name:` (its name, which can be a claim of the client) find entries. The CSV export has the columns `call_id`, `agent_id` and `agent_verified`.

New catalog module `auditeur/events/agents`: `agent.tool_called`, `agent.tool_read` (coalesces), `agent.connected`, `agent.disconnected`, `agent.scopes_updated` and `agent.tools_updated`. Argument values are left out unless named in `keep`, and the error message is `sensitive()`.

What a client chooses is checked before a tool runs, so a call that ran is logged, unless it is a successful read and the adapter is set to `reads: 'skip'`: an agent name or id with the NUL character, a lone surrogate or more than 200 characters is refused before the tool runs; tool names, argument names and call ids are cut to 200 characters; a kept argument value that cannot be stored is masked and named in `invalidArguments`. A person's reason for denying a call is stored only in the encrypted `approval.reason`; the entry's own reason is `approval_denied`. An audited call for the same tool inside another one joins it: one entry, one call id.

New helpers in `auditeur/integrations/agents`: `auditToolCall()`, `denyToolCall()`, `currentToolCall()` and `agentDenied()`. New adapters, each its own subpath with its SDK as an optional peer dependency: `auditMcpServer()` and `auditMcpClient()` (`auditeur/integrations/mcp`, MCP SDK v1 and v2, and `@ai-sdk/mcp`), `auditTools()` and `auditApprovals()` (`auditeur/integrations/ai-sdk`) and `auditToolOptions()` (`auditeur/integrations/openai-agents`).

Breaking: `toolCallInput()` and its types (`ToolCallOptions`, `McpToolResult`, `ToolCallMetadata` and the others) are removed; use the adapters or `auditToolCall()`. `agentActor()` also takes `id` and `verified`. The entry body has a new `callId` member (spec section 3.2), and adapters keep three new search columns, `callId`, `agentId` and `agentName`: the adapter conformance suite is version 8.
