import { AgentToolCalled, AgentToolRead } from '~/catalog/agents.ts';
import { currentStore, runInCall } from '~/context.ts';
import { callerObject, clamp, isPlainObject, MAX_LABEL, setOwn } from '~/data.ts';
import { AuditConfigError } from '~/errors.ts';
import { writerOf } from '~/named-methods.ts';
import { checkAgentActor } from '~/pipeline/snapshots.ts';
import { ulid } from '~/ulid.ts';
import type { AuditInstance } from '~/auditeur-types.ts';
import type { CallScope } from '~/context.ts';
import type { AgentContext, UserRef } from '~/events/inputs.ts';
import type { EventWriter } from '~/pipeline/writer.ts';
import { agentActor } from './actor.ts';

export type ToolCallOutcome =
  | 'succeeded'
  | 'tool_error'
  | 'input_required'
  | 'awaiting_approval'
  | 'protocol_error'
  | 'timeout'
  | 'cancelled';

/**
 * Who allowed or refused a tool call, and how. No SDK records this: the app passes it. Only
 * the approver's id is stored, since a name or an email would need a key of its own.
 */
export interface Approval {
  decision: 'approved' | 'denied';
  /** `null` for an automatic or policy decision. */
  by: UserRef | null;
  /** When it was decided, as an RFC 3339 time. */
  at: string;
  via: 'app' | 'policy' | 'mcp_elicitation';
  approvalId?: string;
  reason?: string;
}

export interface ToolCall {
  tool: string;
  /** The SDK's own id for the call, such as the AI SDK's `toolCallId`. Not the entry's `callId`. */
  toolCallId?: string;
  /** What the tool did in domain words, such as `invoice.send`, when the tool name is not it. */
  action?: string;
  arguments?: Record<string, unknown>;
  /** Argument names whose values are kept. Every other value is left out. */
  keep?: readonly string[];
  /** The tool only reads: it is logged as `agent.tool_read`, which coalesces. */
  readOnly?: boolean;
  approval?: Approval;
}

/** What happened in a call, as the adapter that ran it reads it. */
export interface Verdict {
  outcome?: ToolCallOutcome;
  errorCode?: number | string;
  error?: string;
  /** The reason, when the call was refused. */
  denied?: string | null;
}

export type ReadsMode = 'coalesce' | 'log' | 'skip';

export interface Tracking<R> {
  /** The instance that logs the call. */
  audit: AuditInstance;
  /** `coalesce` (default): a successful read is `agent.tool_read`. `skip`: it is not logged. */
  reads?: ReadsMode;
  /** Reads the result, or the error `run` threw, into a verdict. */
  judge?: (done: { result: R } | { error: unknown }) => Verdict;
  /** Whose agent makes the call. Default `own`: this app's own agent. `served`: another party's agent. */
  side?: 'served' | 'own';
  /** The call goes to a tool on another server (an MCP client). It joins only an outer call of the own agent. */
  remote?: boolean;
  /**
   * Decides `readOnly` after the call, for a lookup that must not delay the tool. It must never
   * reject. It is used instead of `ToolCall.readOnly`.
   */
  readOnlyLater?: Promise<boolean>;
}

/**
 * The entry's reason for a call a person denied. The person's own words are free text, so they
 * stay in the sensitive `metadata.approval.reason`, not in the plain `denialReason`.
 */
const APPROVAL_DENIED = 'approval_denied';

/** The kinds of error that mean "stopped", not "failed". */
const INTERRUPTS = new Set(['GraphInterrupt', 'NodeInterrupt']);

/** Reads an error a tool threw: a failure, unless it is a stop, a timeout or an abort. */
export function verdictOfError(error: unknown): Verdict {
  const name = error instanceof Error ? error.name : '';
  const code = (error as { code?: unknown } | null)?.code;

  if (INTERRUPTS.has(name)) return { outcome: 'awaiting_approval' };

  if (name === 'AbortError') return { outcome: 'cancelled' };

  if (name === 'TimeoutError') return { outcome: 'timeout' };

  return {
    outcome: 'tool_error',
    ...(typeof code === 'number' || typeof code === 'string' ? { errorCode: code } : {}),
    ...(error instanceof Error && error.message !== '' ? { error: error.message } : {}),
  };
}

/**
 * The agent in the context. A client may choose its name, id and user, so the pipeline's own
 * checks for an agent actor run here, before a tool runs: a value the log cannot store must not
 * be found out after the tool's side effects.
 */
function agentOf(): AgentContext {
  const agent = currentStore()?.context.agent;

  if (agent === undefined) {
    throw new AuditConfigError(
      'No agent in the context. Set it with audit.context.run({ agent, ... }, fn).',
    );
  }

  checkAgentActor({ type: 'agent', ...agent });

  return agent;
}

/** The most argument names one entry lists as masked. */
const MAX_MASKED = 100;
/** The longest error message or approval reason one entry keeps. */
const MAX_TEXT = 2000;

/** What a client chose, made safe to store: no lone surrogates, at most `MAX_LABEL` characters. */
function short(value: string): string {
  return clamp(value, MAX_LABEL);
}

/**
 * Kept values that cannot be stored (such as an object with a `$` key) are masked instead, and
 * their names are listed in `invalidArguments`: the call is logged either way.
 */
function maskArguments(
  given: Record<string, unknown> | undefined,
  keep: readonly string[] | undefined,
) {
  const kept: Record<string, unknown> = {};
  const masked: string[] = [];
  const invalid: string[] = [];
  const wanted = new Set(keep ?? []);

  for (const [name, value] of Object.entries(isPlainObject(given) ? given : {})) {
    const key = short(name);

    if (!wanted.has(name)) {
      masked.push(key);
      continue;
    }

    try {
      setOwn(kept, key, callerObject({ [key]: value }, 'argument')[key]);
    } catch {
      masked.push(key);
      invalid.push(key);
    }
  }

  return {
    arguments: kept,
    maskedArguments: masked.sort().slice(0, MAX_MASKED),
    ...(invalid.length === 0 ? {} : { invalidArguments: invalid.sort() }),
  };
}

/** Only the approver's id is kept: a name or an email would need a key of its own. */
function approvalOf(approval: Approval | undefined): { approval?: Approval } {
  if (approval === undefined) return {};

  const { reason, approvalId, ...rest } = approval;
  const by = approval.by === null ? null : { id: short(approval.by.id) };

  return {
    approval: {
      ...rest,
      by,
      ...(approvalId === undefined ? {} : { approvalId: short(approvalId) }),
      ...(reason === undefined ? {} : { reason: clamp(reason, MAX_TEXT) }),
    },
  };
}

function metadataOf(agent: AgentContext, call: Partial<ToolCall>, extra: Record<string, unknown>) {
  return {
    ...(call.tool === undefined ? {} : { tool: short(call.tool) }),
    ...(call.toolCallId === undefined ? {} : { toolCallId: short(call.toolCallId) }),
    ...(call.action === undefined ? {} : { action: short(call.action) }),
    ...maskArguments(call.arguments, call.keep),
    ...approvalOf(call.approval),
    readOnly: call.readOnly === true,
    ...(agent.model === undefined ? {} : { model: short(agent.model) }),
    ...(agent.session === undefined ? {} : { session: short(agent.session) }),
    ...(agent.clientId === undefined ? {} : { clientId: short(agent.clientId) }),
    ...extra,
  };
}

/** A name from `keep`, by tool, when `keep` is a record. Only its own keys count. */
export function keptNames(
  keep: readonly string[] | Readonly<Record<string, readonly string[]>> | undefined,
  tool: string,
): readonly string[] {
  if (keep === undefined) return [];

  if (Array.isArray(keep)) return keep;

  const byTool = keep as Readonly<Record<string, readonly string[]>>;

  return Object.hasOwn(byTool, tool) ? byTool[tool]! : [];
}

/** A number that is not a safe integer cannot be stored as one, so it is kept as text. */
function errorCodeOf(code: number | string): number | string {
  if (typeof code === 'number' && Number.isSafeInteger(code)) return code;

  return short(String(code));
}

function errorFields(verdict: Verdict): Record<string, unknown> {
  return {
    ...(verdict.errorCode === undefined ? {} : { errorCode: errorCodeOf(verdict.errorCode) }),
    ...(verdict.error === undefined ? {} : { error: clamp(verdict.error, MAX_TEXT) }),
  };
}

/**
 * Runs one tool call and logs it as `agent.tool_called` (or `agent.tool_read` for a read-only
 * tool that succeeded): the outcome, the time it took and the names of the arguments. The agent
 * comes from the context. Entries written while `run` works carry the call's id.
 *
 * What `run` throws is logged as `tool_error`, then thrown again. A stop that is not a failure,
 * such as a LangGraph `GraphInterrupt`, is `awaiting_approval`.
 */
export function auditToolCall<R>(
  audit: AuditInstance,
  call: ToolCall,
  run: () => R | Promise<R>,
): Promise<R> {
  return trackToolCall(call, run, { audit });
}

function joins(side: 'served' | 'own', remote: boolean, outerSide: 'served' | 'own'): boolean {
  if (side === 'served') return outerSide === 'served';

  return remote ? outerSide === 'own' : true;
}

/**
 * `auditToolCall()` with a say in how the result is read, for the adapters.
 *
 * Everything the entry needs that a client controls is checked and cut to size before `run`, so
 * a call that ran is logged, unless it is a successful read and `reads` is `'skip'`. Inside an audited call to the same tool on the same side,
 * the outer call is the entry: this one only runs. A served call is joined only by a served
 * call. A call to another server (`remote`) joins only an outer call of the own agent, so a
 * proxy that forwards a served call upstream logs two entries. Any other call of the own agent
 * joins an outer call of either side.
 */
export async function trackToolCall<R>(
  call: ToolCall,
  run: () => R | Promise<R>,
  tracking: Tracking<R>,
): Promise<R> {
  const writer = writerOf(tracking.audit);
  const agent = agentOf();
  const tool = short(call.tool);

  const side = tracking.side ?? 'own';
  const outer = currentStore()?.call;

  if (outer?.tool === tool && joins(side, tracking.remote === true, outer.side)) return run();

  const scope: CallScope = { id: ulid(), tool, side, denial: null };
  const metadata = metadataOf(agent, call, {});
  const judge = tracking.judge ?? ((done) => ('error' in done ? verdictOfError(done.error) : {}));

  return runInCall(scope, async () => {
    const started = performance.now();
    let outcome: { result: R } | { error: unknown };

    try {
      outcome = { result: await run() };
    } catch (error) {
      outcome = { error };
    }

    const readOnly =
      tracking.readOnlyLater === undefined ? call.readOnly === true : await tracking.readOnlyLater;

    await recordToolCall(writer, {
      agent,
      readOnly,
      metadata: { ...metadata, readOnly },
      scope,
      verdict: judge(outcome),
      durationMs: Math.round(performance.now() - started),
      reads: tracking.reads ?? 'coalesce',
    });

    if ('error' in outcome) throw outcome.error;

    return outcome.result;
  });
}

interface CallRecord {
  agent: AgentContext;
  readOnly: boolean;
  /** Made before the tool ran, from the checked call. */
  metadata: ReturnType<typeof metadataOf>;
  scope: CallScope;
  verdict: Verdict;
  durationMs: number;
  reads: ReadsMode;
}

async function recordToolCall(writer: EventWriter<unknown>, recorded: CallRecord): Promise<void> {
  const { agent, scope, verdict } = recorded;
  const given = scope.denial ?? verdict.denied ?? null;
  const reason = given?.trim() === '' ? 'denied' : given;
  const outcome = verdict.outcome ?? 'succeeded';
  const actor = agentActor(agent);

  if (reason !== null) {
    await writer.deny(AgentToolCalled, {
      actor,
      reason: clamp(reason, MAX_TEXT),
      metadata: { ...recorded.metadata, durationMs: recorded.durationMs },
    });

    return;
  }

  const read = recorded.readOnly && outcome === 'succeeded';

  if (read && recorded.reads === 'skip') return;

  const event = read && recorded.reads === 'coalesce' ? AgentToolRead : AgentToolCalled;

  // `agent.tool_read` takes the same input as `agent.tool_called`.
  await writer.log(event as typeof AgentToolCalled, {
    actor,
    metadata: {
      ...recorded.metadata,
      outcome,
      durationMs: recorded.durationMs,
      ...errorFields(verdict),
    },
  });
}

export type ApprovedCall = ToolCall & { approval: Approval };

export interface ApprovalRecordOptions {
  outcome?: ToolCallOutcome;
  idempotencyKey: string;
}

/**
 * Logs an approval decision for a call that does not run now (or ran before), such as a request
 * waiting for a person. With `idempotencyKey`, logging the same decision twice writes it once.
 */
export async function recordApproval(
  audit: AuditInstance,
  call: ApprovedCall,
  options: ApprovalRecordOptions,
): Promise<void> {
  const writer = writerOf(audit);
  const agent = agentOf();
  const actor = agentActor(agent);
  const { idempotencyKey } = options;

  if (call.approval.decision === 'denied') {
    await writer.deny(AgentToolCalled, {
      actor,
      idempotencyKey,
      reason: APPROVAL_DENIED,
      metadata: metadataOf(agent, call, {}),
    });

    return;
  }

  await writer.log(AgentToolCalled, {
    actor,
    idempotencyKey,
    metadata: metadataOf(
      agent,
      call,
      options.outcome === undefined ? {} : { outcome: options.outcome },
    ),
  });
}

/** Logs a call that stopped to wait for a person to decide. */
export async function recordAwaitingApproval(
  audit: AuditInstance,
  call: ToolCall,
  idempotencyKey: string,
): Promise<void> {
  const writer = writerOf(audit);
  const agent = agentOf();

  await writer.log(AgentToolCalled, {
    actor: agentActor(agent),
    idempotencyKey,
    metadata: metadataOf(agent, call, { outcome: 'awaiting_approval' }),
  });
}

/**
 * Marks the tool call in progress as refused, for this reason. Call it where the app refuses,
 * even inside its own `catch`: the entry is then a denial, not a failure. Does nothing outside
 * an audited call.
 */
export function denyToolCall(reason: string): void {
  const call = currentStore()?.call;

  if (call !== undefined) call.denial = reason;
}

/** The tool call in progress, if there is one. */
export function currentToolCall(): { id: string; tool: string } | undefined {
  const call = currentStore()?.call;

  return call === undefined ? undefined : { id: call.id, tool: call.tool };
}

export interface AgentDeniedOptions {
  reason: string;
  /** The request that was refused. A clone is read, to find the tool in a JSON-RPC body. */
  request?: Request;
  tool?: string;
  arguments?: Record<string, unknown>;
  keep?: readonly string[];
  /** Who refused and when, for a call a person denied. */
  approval?: Approval;
}

/**
 * Logs a refusal before any tool ran, such as a missing plan or scope, or a person who denied a
 * call that waited for approval: an `agent.tool_called` denial. With `request`, the tool is
 * read from a clone of the JSON-RPC body.
 */
export async function agentDenied(
  audit: AuditInstance,
  options: AgentDeniedOptions,
): Promise<void> {
  const writer = writerOf(audit);
  const agent = agentOf();
  const found = options.request === undefined ? undefined : await toolOfRequest(options.request);
  const tool = options.tool ?? found?.tool;
  const args = options.arguments ?? found?.arguments;

  await writer.deny(AgentToolCalled, {
    actor: agentActor(agent),
    reason: options.reason,
    metadata: metadataOf(
      agent,
      {
        ...(tool === undefined ? {} : { tool }),
        ...(args === undefined ? {} : { arguments: args }),
        ...(options.keep === undefined ? {} : { keep: options.keep }),
        ...(options.approval === undefined ? {} : { approval: options.approval }),
      },
      {},
    ),
  });
}

async function toolOfRequest(
  request: Request,
): Promise<{ tool: string; arguments?: Record<string, unknown> } | undefined> {
  let body: unknown;

  try {
    body = await request.clone().json();
  } catch {
    return undefined;
  }

  for (const message of Array.isArray(body) ? body : [body]) {
    const params =
      isPlainObject(message) && message.method === 'tools/call' ? message.params : null;

    if (isPlainObject(params) && typeof params.name === 'string') {
      return {
        tool: params.name,
        ...(isPlainObject(params.arguments) ? { arguments: params.arguments } : {}),
      };
    }
  }

  return undefined;
}
