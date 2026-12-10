import type { AsyncLocalStorage } from 'node:async_hooks';
import { AuditConfigError } from './errors.ts';
import type { AuditContext } from './events/index.ts';

/** A context plus its caches, so a snapshot is resolved once per request, not once ever. */
export interface ContextStore {
  context: AuditContext;
  cache: Map<string, Promise<unknown>>;
}

// Loaded once. Workers need the `nodejs_compat` flag; without it, `audit.bind()` still works.
// A browser bundle may give an empty stand-in for the module, without the class.
const storage: AsyncLocalStorage<ContextStore> | null = await import('node:async_hooks').then(
  (module) => {
    if (typeof module.AsyncLocalStorage !== 'function') return null;

    return new module.AsyncLocalStorage<ContextStore>();
  },
  () => null,
);

export function newStore(context: AuditContext, parent?: ContextStore): ContextStore {
  return {
    context: { ...parent?.context, ...definedOnly(context) },
    cache: new Map(),
  };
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
