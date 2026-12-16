import { isPlainObject } from '~/data.ts';
import { AuditConfigError } from '~/errors.ts';
import type { AuditInstance } from '~/auditeur-types.ts';
import type { UserRef } from '~/events/inputs.ts';
import {
  keptNames,
  recordApproval,
  recordAwaitingApproval,
  trackToolCall,
} from './agents/tool-call.ts';
import type { ReadsMode, ToolCall } from './agents/tool-call.ts';

export interface AuditToolsOptions {
  /** Argument names whose values are kept: for all tools, or by tool name. */
  keep?: readonly string[] | Readonly<Record<string, readonly string[]>>;
  /**
   * Tools that only read: their names, a test, or `true` for all. Tools from `@ai-sdk/mcp`
   * carry the server's `readOnlyHint`. Other tools have no such flag: mark them here.
   */
  readOnly?: boolean | readonly string[] | ((tool: string) => boolean);
  reads?: ReadsMode;
}

/** What the AI SDK passes to `execute` as its second argument. */
interface ExecuteOptions {
  toolCallId?: string;
}

/** An AI SDK tool. What this reads of it is `execute` and the `metadata` of MCP tools. */
type ToolLike = object;

interface ToolFields {
  execute?: (...args: never[]) => unknown;
  metadata?: { annotations?: { readOnlyHint?: boolean } };
}

/**
 * Wraps the `execute` of each tool, so every call is logged with the agent from the context and
 * the entries it writes carry the call's id. Parallel calls each get their own id. Tools
 * without `execute` are left as they are.
 *
 * ```ts
 * generateText({ model, tools: auditTools(audit, tools), ... })
 * ```
 *
 * A tool the AI SDK never runs, because it was denied or waits for approval, is logged by
 * `auditApprovals()`.
 */
export function auditTools<T extends Record<string, ToolLike>>(
  audit: AuditInstance,
  tools: T,
  options: AuditToolsOptions = {},
): T {
  const wrapped: Record<string, ToolLike> = {};

  for (const [name, tool] of Object.entries(tools)) {
    const execute = (tool as ToolFields).execute;

    if (typeof execute !== 'function') {
      wrapped[name] = tool;
      continue;
    }

    if (execute.constructor.name === 'AsyncGeneratorFunction') {
      throw new AuditConfigError(
        `auditTools: ${name} streams its result (an async generator), which cannot be logged as one call. Return the final result instead.`,
      );
    }

    wrapped[name] = {
      ...tool,
      execute: ((input: unknown, callOptions?: ExecuteOptions) => {
        const toolCallId = callOptions?.toolCallId;

        return trackToolCall(
          {
            tool: name,
            ...(typeof toolCallId === 'string' ? { toolCallId } : {}),
            ...(isPlainObject(input) ? { arguments: input } : {}),
            keep: keptNames(options.keep, name),
            readOnly: readOnlyOf(options.readOnly, name, tool),
          },
          () => (execute as (...args: unknown[]) => unknown)(input, callOptions),
          { audit, ...(options.reads === undefined ? {} : { reads: options.reads }) },
        );
      }) as never,
    };
  }

  return wrapped as T;
}

function readOnlyOf(
  readOnly: AuditToolsOptions['readOnly'],
  name: string,
  tool: ToolLike,
): boolean {
  if (typeof readOnly === 'boolean') return readOnly;

  if (typeof readOnly === 'function') return readOnly(name);

  if (readOnly !== undefined) return readOnly.includes(name);

  return (tool as ToolFields).metadata?.annotations?.readOnlyHint === true;
}

export interface AuditApprovalsOptions {
  /**
   * Who decided. The AI SDK does not record this, so the app says. Ignored for automatic
   * decisions (`toolApproval` returning `'approved'` or `'denied'`), which have no person.
   */
  by: UserRef | null;
  /** When they decided. Defaults to now. */
  at?: string | Date;
}

interface Part {
  type?: string;
  approvalId?: string;
  toolCallId?: string;
  toolName?: string;
  input?: unknown;
  approved?: boolean;
  reason?: string;
  isAutomatic?: boolean;
  toolCall?: { toolCallId?: string; toolName?: string; input?: unknown };
  content?: unknown;
}

interface Found {
  requests: Map<string, Part>;
  responses: Map<string, Part>;
  calls: Map<string, Part>;
}

interface ResultLike {
  content?: unknown;
  response?: ResponseLike;
}

interface ResponseLike {
  messages?: unknown;
}

/** The list of parts or messages in a `generateText()` result, or in a list of messages. */
function itemsOf(source: unknown): unknown[] {
  if (Array.isArray(source)) return source;

  // A result is an instance of the SDK's own class, not a plain object.
  const result = (typeof source === 'object' && source !== null ? source : {}) as ResultLike;

  if (Array.isArray(result.content)) return result.content;

  const messages = result.response?.messages;

  return Array.isArray(messages) ? messages : [];
}

function collect(
  source: unknown,
  found: Found = { requests: new Map(), responses: new Map(), calls: new Map() },
): Found {
  for (const item of itemsOf(source) as Part[]) {
    if (!isPlainObject(item)) continue;

    if (Array.isArray(item.content)) {
      collect(item.content, found);
      continue;
    }

    if (item.type === 'tool-call' && typeof item.toolCallId === 'string') {
      found.calls.set(item.toolCallId, item);
    } else if (typeof item.approvalId === 'string' && item.type === 'tool-approval-request') {
      found.requests.set(item.approvalId, item);
    } else if (typeof item.approvalId === 'string' && item.type === 'tool-approval-response') {
      found.responses.set(item.approvalId, item);
    }
  }

  return found;
}

/**
 * Logs the approvals in a `generateText()` result or in the messages of a conversation:
 * a request that waits for a person is `awaiting_approval`, an approval or denial is an entry
 * with who decided and when, and an automatic decision (`toolApproval: 'approved'`) is logged
 * with `via: 'policy'`. It is safe to call with a whole conversation each turn: a decision is
 * written once.
 *
 * Call it in the request that gets the result, and again in the request that resumes with the
 * person's answer. That second request must set the agent in the context again: the AI SDK
 * runs the approved tool there.
 */
export async function auditApprovals(
  audit: AuditInstance,
  source: unknown,
  options: AuditApprovalsOptions,
): Promise<void> {
  const found = collect(source);
  const at = (
    options.at instanceof Date ? options.at : new Date(options.at ?? Date.now())
  ).toISOString();

  function callOf(approvalId: string, part: Part): ToolCall {
    const request = found.requests.get(approvalId);
    const toolCallId =
      part.toolCall?.toolCallId ??
      part.toolCallId ??
      request?.toolCall?.toolCallId ??
      request?.toolCallId;
    const known = toolCallId === undefined ? undefined : found.calls.get(toolCallId);
    const input = part.toolCall?.input ?? request?.toolCall?.input ?? known?.input;

    return {
      tool: part.toolCall?.toolName ?? request?.toolCall?.toolName ?? known?.toolName ?? 'unknown',
      ...(toolCallId === undefined ? {} : { toolCallId }),
      ...(isPlainObject(input) ? { arguments: input } : {}),
    };
  }

  for (const [approvalId, response] of found.responses) {
    const automatic = found.requests.get(approvalId)?.isAutomatic === true;
    const approved = response.approved === true;

    await recordApproval(
      audit,
      {
        ...callOf(approvalId, response),
        approval: {
          decision: approved ? 'approved' : 'denied',
          by: automatic ? null : options.by,
          at,
          via: automatic ? 'policy' : 'app',
          approvalId,
          ...(typeof response.reason === 'string' ? { reason: response.reason } : {}),
        },
      },
      { idempotencyKey: `approval:${approvalId}:decided` },
    );
  }

  for (const [approvalId, request] of found.requests) {
    if (request.isAutomatic === true || found.responses.has(approvalId)) continue;

    await recordAwaitingApproval(
      audit,
      callOf(approvalId, request),
      `approval:${approvalId}:requested`,
    );
  }
}
