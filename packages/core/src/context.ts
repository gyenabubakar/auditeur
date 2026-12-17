import type { AsyncLocalStorage } from 'node:async_hooks';
import { AuditConfigError, AuditPermissionError, AuditValidationError } from './errors.ts';
import type { AuditContext } from './events/index.ts';

/** A context plus its caches, so a snapshot is resolved once per request, not once ever. */
export interface ContextStore {
  context: AuditContext;
  cache: Map<string, Promise<unknown>>;
  /** The agent tool call in progress, if any. Entries written during it carry its id. */
  call?: CallScope | undefined;
}

export interface CallScope {
  id: string;
  tool: string;
  /** `served`: another party's agent calls a tool this app serves. `own`: this app's own agent uses a tool. */
  side: 'served' | 'own';
  /** Set by `denyToolCall()`: the call was refused, for this reason. */
  denial: string | null;
  /** What the tool threw, when an SDK turns it into an error result before an adapter sees it. */
  thrown?: unknown;
}

/** What `noteThrown()` kept for the call in progress. */
export function thrownInCall(): unknown {
  return storage?.getStore()?.call?.thrown;
}

/** Keeps what the running tool threw, for the adapter that logs the call. */
export function noteThrown(error: unknown): void {
  const call = storage?.getStore()?.call;

  if (call !== undefined) call.thrown = error;
}

const storage = contextStorage();

/**
 * Made once, with no top-level `await`: one would make every module that imports auditeur load
 * asynchronously, and break apps whose bundles have import cycles. Workers need the
 * `nodejs_compat` flag; without it, or in a browser, there is none and `audit.bind()` still works.
 */
function contextStorage(): AsyncLocalStorage<ContextStore> | null {
  const hooks = (globalThis as { process?: Partial<NodeProcess> }).process?.getBuiltinModule?.(
    'node:async_hooks',
  ) as { AsyncLocalStorage?: typeof AsyncLocalStorage } | undefined;

  return typeof hooks?.AsyncLocalStorage === 'function' ? new hooks.AsyncLocalStorage() : null;
}

export function newStore(context: AuditContext, parent?: ContextStore): ContextStore {
  return {
    context: { ...parent?.context, ...definedOnly(context) },
    cache: new Map(),
    call: parent?.call,
  };
}

export function runInCall<R>(call: CallScope, fn: () => R): R {
  if (storage === null) {
    throw new AuditConfigError(
      'AsyncLocalStorage is not available here (on Cloudflare Workers, turn on nodejs_compat), ' +
        'so tool calls cannot be tracked.',
    );
  }

  const parent = storage.getStore();

  return storage.run({ ...newStore({}, parent), call }, fn);
}

export function currentStore(): ContextStore | undefined {
  return storage?.getStore();
}

export function runInContext<R>(context: AuditContext, fn: () => R): R {
  if (storage === null) {
    throw new AuditConfigError(
      'AsyncLocalStorage is not available here (on Cloudflare Workers, turn on nodejs_compat). ' +
        'Use audit.bind(context) instead.',
    );
  }

  return storage.run(newStore(context, storage.getStore()), fn);
}

function definedOnly(context: AuditContext): AuditContext {
  return Object.fromEntries(
    Object.entries(context).filter((entry) => entry[1] !== undefined),
  ) as AuditContext;
}

/**
 * The tenant an admin call acts on. Inside a context of one tenant, naming another is refused:
 * a request for tenant A must not reach tenant B's streams, holds or keys. Code that runs for
 * every tenant, such as a job, runs outside a context.
 */
export function adminTenant(
  context: AuditContext | undefined,
  tenantId: string | undefined,
  fallback: string | undefined,
): string {
  const tenant = tenantId ?? context?.tenantId ?? fallback;

  if (tenant === undefined) {
    throw new AuditValidationError('Pass tenantId, or call this inside a context with a tenant');
  }

  if (context?.tenantId !== undefined && context.tenantId !== tenant) {
    throw new AuditPermissionError(
      `Acting on ${tenant} from a context of ${context.tenantId} is not allowed`,
    );
  }

  return tenant;
}
