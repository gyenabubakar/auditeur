import { noteThrown, runInContext, thrownInCall } from '~/context.ts';
import { AuditConfigError } from '~/errors.ts';
import { keptNames, trackToolCall, verdictOfError } from '~/integrations/agents/tool-call.ts';
import type { AuditInstance } from '~/auditeur-types.ts';
import type { AuditContext } from '~/events/inputs.ts';
import type { ReadsMode, ToolCall, Verdict } from '~/integrations/agents/tool-call.ts';
import { protocolErrorOf, verdictOfMcpError, verdictOfResult } from './judge.ts';
import type { McpProtocolError, McpToolResult } from './judge.ts';

/** What `denied` gets about a finished call. */
export interface McpCallSummary {
  tool: string;
  /** What the tool threw, when the SDK saw it. Tools that catch their own errors show none. */
  error?: unknown;
  result?: McpToolResult;
  /** The JSON-RPC error, when the call ended in one. */
  protocolError?: McpProtocolError;
}

export interface AuditMcpServerOptions {
  /** Argument names whose values are kept: for all tools, or by tool name. */
  keep?: readonly string[] | Readonly<Record<string, readonly string[]>>;
  /**
   * Tools that only read: their names, a test, or `true` for all. By default a tool is read-only
   * when its `annotations.readOnlyHint` says so.
   */
  readOnly?: boolean | readonly string[] | ((tool: string) => boolean);
  /** Return a reason to log the call as refused, such as when your tool says "plan limit". */
  denied?: (call: McpCallSummary) => string | null | undefined;
  /**
   * The context of each call, built from what the SDK gives the handler. For stdio, and for
   * `McpAgent`, where the context set around the request does not reach the tool.
   */
  context?: (extra: unknown) => AuditContext | undefined;
  /** `coalesce` (default): successful reads are `agent.tool_read`. `log`: `agent.tool_called`. */
  reads?: ReadsMode;
}

type Handler = (...args: never[]) => unknown;

/** The part of an MCP server this reads. v1 and v2 `McpServer` and `Server` all fit. */
interface LowLevel {
  setRequestHandler?: (...args: never[]) => unknown;
  use?: (method: string, middleware: Handler) => unknown;
  _requestHandlers?: Map<string, Handler>;
}

interface Registering {
  server?: LowLevel;
  registerTool?: (...args: never[]) => unknown;
  tool?: (...args: never[]) => unknown;
  _registeredTools?: Record<
    string,
    { annotations?: { readOnlyHint?: boolean }; handler?: Handler }
  >;
}

export type McpServerLike = object;

const AUDITED = new WeakSet<object>();
const NOTING = new WeakSet<Handler>();

/**
 * Logs every `tools/call` the server gets, with the agent from the context: one
 * `agent.tool_called` per call (or `agent.tool_read`), and every entry the tool writes carries
 * the call's id. Works for the MCP SDK v1 (`@modelcontextprotocol/sdk`) and v2
 * (`@modelcontextprotocol/server`), for `McpServer` and the low-level `Server`.
 *
 * Call it before you register your tools, so a tool's thrown error is seen. Inside
 * `createMcpHandler`, call it in the factory.
 *
 * The v1 SDK turns unknown tools, disabled tools and bad arguments into error results, so
 * they show as `tool_error`. v2 answers them with a protocol error, shown as `protocol_error`.
 */
export function auditMcpServer<S extends McpServerLike>(
  audit: AuditInstance,
  server: S,
  options: AuditMcpServerOptions = {},
): S {
  const registering = server as Registering;
  const low = registering.server ?? (server as LowLevel);

  if (AUDITED.has(low)) throw new AuditConfigError('This MCP server is already audited');

  AUDITED.add(low);

  const wrapHandler = callWrapper(audit, registering, options);

  if (typeof low.use === 'function') {
    low.use('tools/call', ((
      request: CallRequest,
      ctx: unknown,
      next: (request: unknown, ctx: unknown) => unknown,
    ) => wrapHandler(request, ctx, () => next(request, ctx))) as Handler);
  } else {
    patchV1(
      low,
      (handler) =>
        ((request: CallRequest, extra: unknown) =>
          wrapHandler(request, extra, () =>
            (handler as (...args: unknown[]) => unknown)(request, extra),
          )) as Handler,
    );
  }

  noteThrownErrors(registering);

  return server;
}

/**
 * The same as `auditMcpServer()`, as a v2 `ServerExtension`:
 * `new McpServer(info, { extensions: [auditMcpExtension(audit)] })`.
 */
export function auditMcpExtension(
  audit: AuditInstance,
  options: AuditMcpServerOptions = {},
): McpExtension {
  return {
    id: 'dev.auditeur/audit',
    setup(ctx) {
      auditMcpServer(audit, ctx.mcp, options);
    },
  };
}

export interface McpExtensionContext {
  readonly mcp: object;
}

/** The shape of the v2 SDK's `ServerExtension`. */
export interface McpExtension {
  readonly id: string;
  setup(ctx: McpExtensionContext): void;
}

interface CallParams {
  name?: string;
  arguments?: Record<string, unknown>;
}

interface CallRequest {
  params?: CallParams;
}

function callWrapper(
  audit: AuditInstance,
  registering: Registering,
  options: AuditMcpServerOptions,
) {
  return function audited(
    request: CallRequest,
    extra: unknown,
    next: () => unknown,
  ): Promise<unknown> {
    const tool = request.params?.name ?? 'unknown';
    const call: ToolCall = {
      tool,
      ...(request.params?.arguments === undefined ? {} : { arguments: request.params.arguments }),
      keep: keptNames(options.keep, tool),
      readOnly: readOnlyOf(options.readOnly, tool, registering),
    };

    function track() {
      return trackToolCall(call, async () => next(), {
        audit,
        ...(options.reads === undefined ? {} : { reads: options.reads }),
        judge: (done) => judge(done, tool, options),
        side: 'served',
      });
    }

    const context = options.context?.(extra);

    return context === undefined ? track() : runInContext(context, track);
  };
}

function readOnlyOf(
  readOnly: AuditMcpServerOptions['readOnly'],
  tool: string,
  registering: Registering,
): boolean {
  if (typeof readOnly === 'boolean') return readOnly;

  if (typeof readOnly === 'function') return readOnly(tool);

  if (readOnly !== undefined) return readOnly.includes(tool);

  return registering._registeredTools?.[tool]?.annotations?.readOnlyHint === true;
}

function judge(
  done: { result: unknown } | { error: unknown },
  tool: string,
  options: AuditMcpServerOptions,
): Verdict {
  const thrown = thrownInCall();
  let verdict: Verdict;
  const summary: McpCallSummary = { tool };

  if ('error' in done) {
    verdict = verdictOfMcpError(done.error);
    summary.error = done.error;

    const protocol = protocolErrorOf(done.error);

    if (protocol !== undefined) summary.protocolError = protocol;
  } else {
    verdict = verdictOfResult(done.result as McpToolResult);
    summary.result = done.result as McpToolResult;

    if (thrown !== undefined) {
      summary.error = thrown;

      if (verdict.outcome === 'tool_error') verdict = verdictOfError(thrown);
    }
  }

  const denied = options.denied?.(summary);

  return denied == null ? verdict : { ...verdict, denied };
}

function isToolsCall(schema: unknown): boolean {
  const method = (
    schema as { shape?: { method?: { value?: unknown; _def?: { value?: unknown } } } }
  )?.shape?.method;

  return (method?.value ?? method?._def?.value) === 'tools/call';
}

/** v1 has no middleware: the `tools/call` handler is wrapped as it is set, or now if it is set. */
function patchV1(low: LowLevel, wrap: (handler: Handler) => Handler): void {
  const set = low.setRequestHandler;

  if (typeof set !== 'function') {
    throw new AuditConfigError(
      'auditMcpServer() takes an McpServer or Server of @modelcontextprotocol/sdk or @modelcontextprotocol/server',
    );
  }

  const existing = low._requestHandlers?.get('tools/call');

  if (existing !== undefined) low._requestHandlers!.set('tools/call', wrap(existing));

  low.setRequestHandler = ((schema: never, handler: Handler) =>
    (set as (...args: unknown[]) => unknown).call(
      low,
      schema,
      isToolsCall(schema) ? wrap(handler) : handler,
    )) as never;
}

function noting(handler: Handler): Handler {
  if (NOTING.has(handler)) return handler;

  const wrapped = async function (this: unknown, ...args: never[]) {
    try {
      return await handler.apply(this, args);
    } catch (error) {
      noteThrown(error);

      throw error;
    }
  } as Handler;

  NOTING.add(wrapped);

  return wrapped;
}

/**
 * The SDKs turn what a tool throws into an error result before the `tools/call` handler sees
 * it, so the thrown error is kept from the tool's own callback.
 */
function noteThrownErrors(registering: Registering): void {
  for (const method of ['registerTool', 'tool'] as const) {
    const original = registering[method];

    if (typeof original !== 'function') continue;

    registering[method] = ((...args: unknown[]) => {
      const last = args.length - 1;

      if (typeof args[last] === 'function') args[last] = noting(args[last] as Handler);

      return (original as (...a: unknown[]) => unknown).apply(registering, args);
    }) as never;
  }

  for (const tool of Object.values(registering._registeredTools ?? {})) {
    if (typeof tool.handler === 'function') tool.handler = noting(tool.handler);
  }
}
