---
'auditeur': minor
---

The compliance packs know the agent events, as optional events. SOC 2: CC6.2 adds `agent.connected` and `agent.disconnected` (with a new question), CC6.3 adds `agent.scopes_updated` and `agent.tools_updated` (with a new question), and CC6.6 adds `agent.tool_called` (with a new question about refused tool calls). ISO 27001: A.5.15 adds `agent.scopes_updated` and `agent.tools_updated` (with a new question). The questions have all twelve languages. An app without AI agents does not register these events, and the packs still start. An app that registers them gets the questions, and `coverage()` reports a registered agent event with no entries as a warning, never as an error.
