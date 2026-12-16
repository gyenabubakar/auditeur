import { createInstance } from '~/auditeur.ts';
import { importKek } from '~/crypto.ts';
import { decodeEntry } from '~/decode.ts';
import { toBase64Url } from '~/encoding.ts';
import { AuditError } from '~/errors.ts';
import { memoryAdapter } from '~/memory/adapter.ts';
import { memoryKeyStore } from '~/memory/key-store.ts';
import { keepWriter, writerOf } from '~/named-methods.ts';
import type { KeyStore } from '~/adapter.ts';
import type { Auditeur, AuditeurOptions } from '~/auditeur-types.ts';
import type { AuditContext, EventHandle, EventMap } from '~/events/index.ts';
import type { MemoryAdapter } from '~/memory/adapter.ts';
import type { MemoryTx } from '~/memory/tx.ts';
import type { AuditEntry } from '~/types.ts';

/** A fixed key for tests only. Never use it outside tests. */
export const TEST_KEK = toBase64Url(new Uint8Array(32).fill(7));

/** The fixed database clock of test instances. */
export const TEST_NOW = new Date('2026-01-01T00:00:00.000Z');

export interface TestAuditOptions<E extends EventMap = EventMap> extends Omit<
  AuditeurOptions<MemoryTx, E>,
  'database' | 'keys'
> {
  /** The database clock. Defaults to `TEST_NOW`. */
  clock?: () => Date;
}

/** A partial entry to match. Strings can be matched with a regular expression. */
export type EntryMatch = DeepMatch<AuditEntry>;

type DeepMatch<T> = T extends string
  ? string | RegExp
  : T extends readonly unknown[]
    ? T
    : T extends object
      ? { [K in keyof T]?: DeepMatch<T[K]> }
      : T;

export interface DenialMatch extends Omit<EntryMatch, 'denialReason'> {
  reason?: string | RegExp;
}

/**
 * A test instance. It accepts any `tx`, so it can be passed where code takes the write methods
 * of an instance of any adapter: `AuditWriter<Tx, typeof events>`.
 */
export interface TestAudit<E extends EventMap = EventMap> extends Auditeur<unknown, E> {
  readonly database: MemoryAdapter;
  /** Runs `fn` with a context, as `audit.context.run` does. */
  run<R>(context: AuditContext, fn: () => R): R;
  /** Every entry written so far, decrypted, oldest first. */
  entries(): Promise<AuditEntry[]>;
  /** Resolves with the first allowed entry of `event` that matches, or throws. */
  expectLogged(event: EventHandle, match?: EntryMatch): Promise<AuditEntry>;
  /** Resolves with the first denied entry of `event` that matches, or throws. */
  expectDenied(event: EventHandle, match?: DenialMatch): Promise<AuditEntry>;
  /** Throws if anything was written. */
  expectNothingLogged(): Promise<void>;
}

/**
 * An instance for tests: a memory database with a fixed clock and a fixed key. Any `tx` the code
 * passes is accepted, and the entry is written at once. Code under test that imports your
 * instance writes here when the test mocks that module to export this one instead.
 */
export function createTestAudit<E extends EventMap>(options: TestAuditOptions<E>): TestAudit<E> {
  const database = memoryAdapter({ clock: options.clock ?? (() => TEST_NOW), acceptAnyTx: true });
  const keyStore: Promise<KeyStore<unknown>> = importKek(TEST_KEK).then(memoryKeyStore);
  const lazyKeys = lazyKeyStore(keyStore);
  // The memory adapter accepts any `tx`, so the instance takes the `tx` of any adapter's code.
  const audit = createInstance({ ...options, database, keys: lazyKeys }, true) as Auditeur<
    unknown,
    E
  >;

  async function entries(): Promise<AuditEntry[]> {
    const store = await keyStore;

    return Promise.all(database.entries().map((entry) => decodeEntry(entry, store)));
  }

  async function find(
    event: EventHandle,
    outcome: AuditEntry['outcome'],
    match: EntryMatch,
  ): Promise<AuditEntry> {
    const all = await entries();
    const found = all.find(
      (entry) =>
        entry.action === event.action && entry.outcome === outcome && matches(entry, match),
    );

    if (found === undefined) {
      const written =
        all.map((entry) => `  ${entry.action} (${entry.outcome})`).join('\n') || '  nothing';

      throw new AuditError(
        `Expected a matching ${outcome} ${event.action} entry. Written:\n${written}\nMatch: ${show(match)}`,
      );
    }

    return found;
  }

  const test: TestAudit<E> = {
    ...audit,
    database,
    run: (context, fn) => audit.context.run(context, fn),
    entries,
    expectLogged: (event, match = {}) => find(event, 'allowed', match),
    expectDenied(event, match = {}) {
      const { reason, ...rest } = match;

      return find(event, 'denied', reason === undefined ? rest : { ...rest, denialReason: reason });
    },
    async expectNothingLogged() {
      const all = await entries();

      if (all.length > 0) {
        throw new AuditError(
          `Expected nothing logged, found: ${all.map((entry) => entry.action).join(', ')}`,
        );
      }
    },
  };

  keepWriter(test, writerOf(audit));

  return test;
}

/** A key store that waits for the real one, so createTestAudit can stay synchronous. */
function lazyKeyStore(store: Promise<KeyStore<unknown>>): KeyStore<unknown> {
  return {
    keysFor: async (tx, tenantId, request) => (await store).keysFor(tx, tenantId, request),
    getKey: async (tenantId, kid, tx) => (await store).getKey(tenantId, kid, tx),
    destroy: async (tenantId, kids) => (await store).destroy(tenantId, kids),
    subjectKids: async (tenantId, subjectId) => (await store).subjectKids(tenantId, subjectId),
  };
}

function matches(actual: unknown, expected: unknown): boolean {
  if (expected instanceof RegExp) return typeof actual === 'string' && expected.test(actual);

  if (Array.isArray(expected)) {
    return (
      Array.isArray(actual) &&
      actual.length === expected.length &&
      expected.every((item, index) => matches(actual[index], item))
    );
  }

  if (typeof expected === 'object' && expected !== null) {
    if (typeof actual !== 'object' || actual === null) return false;

    return Object.entries(expected).every((pair) =>
      matches((actual as Record<string, unknown>)[pair[0]], pair[1]),
    );
  }

  return Object.is(actual, expected);
}

function show(match: unknown): string {
  return JSON.stringify(match, (_key, value) => (value instanceof RegExp ? String(value) : value));
}
