import { isPlainObject } from '~/data.ts';
import { verdictOfError } from '~/integrations/agents/tool-call.ts';
import type { Verdict } from '~/integrations/agents/tool-call.ts';

/** MCP's code for a request that took too long. */
const REQUEST_TIMEOUT = -32001;

/**
 * The `result` of an MCP `tools/call`, or the `{ toolResult }` shape of servers older than
 * revision 2024-11-05, which has no error flag.
 */
export type McpToolResult = object;

export interface McpProtocolError {
  code: number;
  message: string;
}

/**
 * A JSON-RPC error from either SDK: `McpError` (v1) and `ProtocolError` (v2) carry a numeric
 * code. v2's `SdkError` carries a string code, `REQUEST_TIMEOUT` for a timeout.
 */
export function protocolErrorOf(error: unknown): McpProtocolError | undefined {
  const name = error instanceof Error ? error.name : '';
  const code = (error as { code?: unknown } | null)?.code;

  const known = name === 'McpError' || name === 'ProtocolError' || name === 'MCPClientError';

  if (known && typeof code === 'number') return { code, message: (error as Error).message };

  return undefined;
}

/** What a result says about the call. A result's content is never copied, only its outcome. */
export function verdictOfResult(result: McpToolResult | null | undefined): Verdict {
  if (!isPlainObject(result) || 'toolResult' in result) return {};

  if (result.resultType === 'input_required') return { outcome: 'input_required' };

  return result.isError === true ? { outcome: 'tool_error' } : {};
}

/** What an error from the MCP SDK says about the call. */
export function verdictOfMcpError(error: unknown): Verdict {
  const protocol = protocolErrorOf(error);
  const code = (error as { code?: unknown } | null)?.code;
  const message = error instanceof Error ? error.message : '';

  // Both SDKs give an abort the code of a timeout: only the message tells them apart.
  if (message.includes('AbortError')) return { outcome: 'cancelled' };

  if (protocol?.code === REQUEST_TIMEOUT || code === 'REQUEST_TIMEOUT') {
    return { outcome: 'timeout', errorCode: protocol?.code ?? 'REQUEST_TIMEOUT' };
  }

  // `@ai-sdk/mcp` has no code for a timeout.
  if (error instanceof Error && error.name === 'MCPClientError' && /timed out/i.test(message)) {
    return { outcome: 'timeout' };
  }

  if (protocol !== undefined) {
    return { outcome: 'protocol_error', errorCode: protocol.code, error: protocol.message };
  }

  return verdictOfError(error);
}
