import type { ActorInput, UserRef } from '~/events/inputs.ts';

export interface AgentActorOptions {
  /** The agent, such as `support-bot` or an MCP client's name. */
  name: string;
  /** The user the agent acts for, when there is one. */
  onBehalfOf?: UserRef | null | undefined;
}

/** An AI agent as the actor. */
export function agentActor(options: AgentActorOptions): ActorInput {
  return { type: 'agent', name: options.name, onBehalfOf: options.onBehalfOf ?? null };
}

/**
 * The `result` of an MCP `tools/call` response (spec revision 2026-07-28), or the
 * `{ toolResult }` shape of servers older than revision 2024-11-05, which has no error flag.
 */
export type McpToolResult =
  | {
      /** `complete`, or `input_required` when the server needs more input first. */
      resultType?: string | undefined;
      isError?: boolean | undefined;
    }
  | { toolResult: unknown };

/** A JSON-RPC error, as an MCP server returns for an unknown tool or a bad request. */
export interface McpProtocolError {
  code: number;
  message?: string;
}

export interface ToolCallOptions {
  /** The tool's name, as in `params.name`. */
  tool: string;
  /** The call's arguments, as in `params.arguments`. */
  args?: Record<string, unknown> | null | undefined;
  /** Argument names whose values are kept. Every other value is left out. */
  keep?: readonly string[] | undefined;
  result?: McpToolResult | null | undefined;
  error?: McpProtocolError | null | undefined;
}

export type ToolCallOutcome =
  'called' | 'succeeded' | 'tool_error' | 'input_required' | 'protocol_error';

export interface ToolCallMetadata {
  tool: string;
  /** Only the arguments named in `keep`. */
  arguments: Record<string, unknown>;
  /** The names of the arguments whose values were left out, sorted. */
  maskedArguments: string[];
  /** `called` when no result or error was given. */
  outcome: ToolCallOutcome;
  /** The JSON-RPC error code, for `protocol_error`. */
  errorCode?: number;
}

export interface ToolCallInput {
  metadata: ToolCallMetadata;
}

/**
 * The `.log()` input for one tool call. Argument values are left out unless their name is in
 * `keep`, since tool arguments often hold tokens, passwords or personal data; only the names
 * of the others are kept. The result's content is never copied, only its outcome.
 */
export function toolCallInput(options: ToolCallOptions): ToolCallInput {
  const keep = new Set(options.keep ?? []);
  const kept: Record<string, unknown> = {};
  const masked: string[] = [];

  for (const [name, value] of Object.entries(options.args ?? {})) {
    if (keep.has(name)) kept[name] = value;
    else masked.push(name);
  }

  const metadata: ToolCallMetadata = {
    tool: options.tool,
    arguments: kept,
    maskedArguments: masked.sort(),
    outcome: outcomeOf(options),
  };

  if (options.error) metadata.errorCode = options.error.code;

  return { metadata };
}

function outcomeOf(options: ToolCallOptions): ToolCallOutcome {
  if (options.error) return 'protocol_error';

  if (!options.result) return 'called';

  const { result } = options;

  if ('toolResult' in result) return 'succeeded';

  if (result.resultType === 'input_required') return 'input_required';

  return result.isError === true ? 'tool_error' : 'succeeded';
}
