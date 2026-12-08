# AI agents and MCP

`auditeur/integrations/agents` has two helpers for actions that an AI agent takes.

```ts
import { defineEvent, sensitive } from 'auditeur';
import { agentActor, toolCallInput } from 'auditeur/integrations/agents';
import * as z from 'zod';

export const ToolCalled = defineEvent('agent.tool_called', {
  standalone: true,
  metadata: z.object({
    tool: z.string(),
    arguments: z.record(z.string(), z.unknown()),
    maskedArguments: z.array(z.string()),
    outcome: z.enum(['called', 'succeeded', 'tool_error', 'input_required', 'protocol_error']),
    errorCode: z.number().optional(),
  }),
  privacy: { 'metadata.arguments': sensitive() },
});

// With an MCP `tools/call` request and its response:
await ToolCalled.log({
  tenantId,
  actor: agentActor({ name: 'support-bot', onBehalfOf: user }),
  ...toolCallInput({
    tool: request.params.name,
    args: request.params.arguments,
    keep: ['location'],
    result: response.result,
    error: response.error,
  }),
});
```

## `agentActor({ name, onBehalfOf })`

Returns the `agent` actor: `{ type: 'agent', name, onBehalfOf }`. `onBehalfOf` is the user the
agent acts for, or `null` for an agent that acts on its own, such as a nightly job. Use it for
any entry the agent causes, not only tool calls.

## `toolCallInput({ tool, args, keep, result, error })`

Returns `{ metadata }`:

- `tool`: the tool's name.
- `arguments`: only the arguments named in `keep`.
- `maskedArguments`: the names of the other arguments, sorted. Their values are never passed to
  Auditeur, so they are not stored, encrypted or hashed anywhere.
- `outcome`, read from the response:

  | Outcome          | When                                                        |
  | ---------------- | ----------------------------------------------------------- |
  | `succeeded`      | a result without `isError: true`                            |
  | `tool_error`     | a result with `isError: true`                               |
  | `input_required` | a result with `resultType: 'input_required'`                |
  | `protocol_error` | a JSON-RPC `error`; its `code` is kept as `errorCode`       |
  | `called`         | no result and no error, such as when you log before calling |

**Arguments are masked by default** because agents pass tokens, passwords and personal data
as tool arguments. Name in `keep` only the arguments that you know are safe and that you need
to answer "what did the agent do?". Even then, mark `metadata.arguments` as `sensitive()`, as
above, so a single entry can be redacted later.

**The result's content is never copied**, only the outcome: tool output can hold anything.

The field names follow the MCP specification, revision 2026-07-28: `params.name` and
`params.arguments` in the request, and `result.isError`, `result.resultType` or `error.code` in
the response. Older revisions have no `resultType`; the helper works with them too.
