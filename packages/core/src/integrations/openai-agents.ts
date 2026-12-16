import { isPlainObject } from '~/data.ts';
import type { AuditInstance } from '~/auditeur-types.ts';
import { trackToolCall } from './agents/tool-call.ts';
import type { Approval, ReadsMode } from './agents/tool-call.ts';

export interface AuditToolOptionsOptions {
  /** Argument names whose values are kept. */
  keep?: readonly string[];
  /** The tool only reads. The OpenAI Agents SDK has no flag for it, except on MCP tools. */
  readOnly?: boolean;
  reads?: ReadsMode;
  /**
   * Who approved the call, when the tool has `needsApproval` and the call was approved. The SDK
   * does not record it: the app looks it up by the SDK's call id.
   */
  approval?: (call: { toolCallId: string | undefined; input: unknown }) => Approval | undefined;
}

interface ToolCallDetails {
  callId?: string;
}

/** What the SDK passes to `execute` as its third argument. */
interface ToolDetails {
  toolCall?: ToolCallDetails;
}

interface ToolOptionsLike {
  name?: string;
  execute?: (...args: never[]) => unknown;
}

/**
 * Wraps the `execute` of the options you pass to `tool()`, so each call is logged with the agent
 * from the context and the entries it writes carry the call's id:
 *
 * ```ts
 * const search = tool(auditToolOptions(audit, { name: 'search', parameters, execute }));
 * ```
 *
 * Wrap the options, not the tool the SDK returns: its `invoke` turns an error into text for the
 * model, so the error never reaches the wrapper.
 *
 * A tool with `needsApproval` runs in the request that approves it (`run(agent, state)`): that
 * request must set the agent in the context again.
 */
export function auditToolOptions<O extends ToolOptionsLike>(
  audit: AuditInstance,
  options: O,
  settings: AuditToolOptionsOptions = {},
): O {
  const { execute } = options;

  if (typeof execute !== 'function') return options;

  const tool = options.name ?? 'unknown';

  return {
    ...options,
    execute: ((input: unknown, context: unknown, details?: ToolDetails) => {
      const toolCallId = details?.toolCall?.callId;
      const approval = settings.approval?.({ toolCallId, input });

      return trackToolCall(
        {
          tool,
          ...(toolCallId === undefined ? {} : { toolCallId }),
          ...(isPlainObject(input) ? { arguments: input } : {}),
          keep: settings.keep ?? [],
          readOnly: settings.readOnly === true,
          ...(approval === undefined ? {} : { approval }),
        },
        () => (execute as (...args: unknown[]) => unknown)(input, context, details),
        { audit, ...(settings.reads === undefined ? {} : { reads: settings.reads }) },
      );
    }) as never,
  };
}
