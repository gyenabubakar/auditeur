import { currentStore } from '~/context.ts';
import { AuditConfigError } from '~/errors.ts';
import { keptNames, trackToolCall } from '~/integrations/agents/tool-call.ts';
import type { AuditInstance } from '~/auditeur-types.ts';
import type { ReadsMode, Verdict } from '~/integrations/agents/tool-call.ts';
import { verdictOfMcpError, verdictOfResult } from './judge.ts';
import type { McpToolResult } from './judge.ts';

export interface AuditMcpClientOptions {
  /** Argument names whose values are kept: for all tools, or by tool name. */
  keep?: readonly string[] | Readonly<Record<string, readonly string[]>>;
  /**
   * Tools that only read: their names, a test, or `true` for all. By default a tool is read-only
   * when its `annotations.readOnlyHint` says so, as `listTools()` returns it: if the tool is not
   * known yet, the client lists all pages next to the call, and the call never waits for it.
   */
  readOnly?: boolean | readonly string[] | ((tool: string) => boolean);
  reads?: ReadsMode;
}

interface CallToolParams {
  name: string;
  arguments?: Record<string, unknown> | undefined;
}

/** Any MCP client with `callTool`: the v1 and v2 `Client`, and the `@ai-sdk/mcp` client. */
export interface McpClientLike {
  callTool: (params: never, ...rest: never[]) => Promise<unknown>;
}

const AUDITED = new WeakSet<object>();

/**
 * Logs each `callTool` an agent makes through this client, with the agent from the context.
 * The tool name and the argument names are logged, never the result's content.
 *
 * A timeout (`McpError` -32001 in v1, `SdkError` `REQUEST_TIMEOUT` in v2) is `timeout`, an
 * abort is `cancelled`, and a JSON-RPC error is `protocol_error`. `@ai-sdk/mcp` retries a call
 * inside `callTool`: the retries are one entry, not several.
 */
export function auditMcpClient<C extends McpClientLike>(
  audit: AuditInstance,
  client: C,
  options: AuditMcpClientOptions = {},
): C {
  if (AUDITED.has(client)) throw new AuditConfigError('This MCP client is already audited');

  AUDITED.add(client);

  const original = client.callTool.bind(client) as (...args: unknown[]) => Promise<unknown>;

  const hints = readOnlyHints(client);

  (client as { callTool: unknown }).callTool = (async (
    params: CallToolParams,
    ...rest: unknown[]
  ) => {
    const tool = params.name;
    const lookup = options.readOnly === undefined && currentStore()?.context.agent !== undefined;

    return trackToolCall(
      {
        tool,
        ...(params.arguments === undefined ? {} : { arguments: params.arguments }),
        keep: keptNames(options.keep, tool),
        readOnly: lookup ? false : readOnlyOf(options.readOnly, tool),
      },
      () => original(params, ...rest),
      {
        audit,
        ...(options.reads === undefined ? {} : { reads: options.reads }),
        judge: judgeCall,
        remote: true,
        ...(lookup ? { readOnlyLater: hints(tool) } : {}),
      },
    );
  }) as never;

  return client;
}

function judgeCall(done: { result: unknown } | { error: unknown }): Verdict {
  if ('error' in done) return verdictOfMcpError(done.error);

  return verdictOfResult(done.result as McpToolResult);
}

function readOnlyOf(readOnly: AuditMcpClientOptions['readOnly'], tool: string): boolean {
  if (typeof readOnly === 'boolean') return readOnly;

  if (typeof readOnly === 'function') return readOnly(tool);

  return readOnly?.includes(tool) === true;
}

interface ListedTool {
  name?: string;
  annotations?: { readOnlyHint?: boolean };
}

/** How long a lookup may take, and how long the next one waits after a failed or slow one. */
const LOOKUP_TIMEOUT_MS = 2000;
const LOOKUP_BACKOFF_MS = 30_000;
/** The most pages one lookup reads, so a list that never ends cannot hold it. */
const MAX_PAGES = 50;

/**
 * The tools' `readOnlyHint`, from every `listTools()` result this client returns. A tool not
 * listed yet is looked up by reading all pages once. The lookup runs next to the call and only
 * decides which event is written, so it never delays the tool: it gives up after a short time
 * (the tool is then not read-only), and a failed or slow one is tried again after a back-off.
 */
function readOnlyHints(client: McpClientLike): (tool: string) => Promise<boolean> {
  const known = new Map<string, boolean>();
  const lister = (client as { listTools?: (...args: unknown[]) => Promise<unknown> }).listTools;

  if (typeof lister !== 'function') return async () => false;

  const list = lister.bind(client);
  const sdkParams =
    typeof (client as { getServerCapabilities?: unknown }).getServerCapabilities === 'function';
  let listed = false;
  let pending: Promise<void> | undefined;
  let retryAt = 0;

  function remember(result: unknown): void {
    const tools = (result as { tools?: unknown } | null)?.tools;

    if (!Array.isArray(tools)) return;

    for (const tool of tools as ListedTool[]) {
      if (typeof tool?.name === 'string') {
        known.set(tool.name, tool.annotations?.readOnlyHint === true);
      }
    }
  }

  function pageArgument(cursor: string): unknown {
    return sdkParams ? { cursor } : { params: { cursor } };
  }

  async function listAll(): Promise<void> {
    let cursor: string | undefined;

    for (let page = 0; page < MAX_PAGES; page += 1) {
      const result = await list(cursor === undefined ? undefined : pageArgument(cursor));

      remember(result);

      const next = (result as { nextCursor?: unknown } | null)?.nextCursor;

      if (typeof next !== 'string' || next === '') break;

      cursor = next;
    }

    listed = true;
  }

  (client as unknown as { listTools: unknown }).listTools = async (...args: unknown[]) => {
    const result = await list(...args);

    remember(result);

    return result;
  };

  return async (tool) => {
    if (!known.has(tool) && !listed && Date.now() >= retryAt) {
      pending ??= listAll().catch(() => {
        retryAt = Date.now() + LOOKUP_BACKOFF_MS;
      });

      const running = pending;
      let timer: ReturnType<typeof setTimeout> | undefined;

      await Promise.race([
        running,
        new Promise<void>((resolve) => {
          timer = setTimeout(() => {
            retryAt = Date.now() + LOOKUP_BACKOFF_MS;
            resolve();
          }, LOOKUP_TIMEOUT_MS);
        }),
      ]);

      clearTimeout(timer);

      if (pending === running) pending = undefined;
    }

    return known.get(tool) === true;
  };
}
