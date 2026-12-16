import { AuditError } from 'auditeur';
import type { MutationWatch } from 'auditeur';
import { TABLES } from '~/sql/names.ts';
import type { Statement } from './statements.ts';

/** What one transaction has done so far. */
export interface TxLog {
  /** Each audited table it changed, with the stack of the first change. */
  changed: Map<string, string>;
  /** Whether Auditeur wrote an entry in it. */
  audited: boolean;
}

/** Turns what a binding sees of the app's statements into warnings or errors. */
export interface MutationWatcher {
  /** Records a statement run in the transaction of `log`. */
  inTransaction(log: TxLog, statement: Statement, stack: string): void;
  /** A statement run outside any transaction. In `throw` mode, throws if it must not run. */
  outsideTransaction(statement: Statement, stack: string): void;
  /** Warns, or throws, if the transaction changed an audited table with no entry. */
  commit(log: TxLog): void;
  /** Throws, listing every change with no entry seen since the last call. */
  expectEveryMutationAudited(): void;
}

/** Tables Auditeur writes when the app logs in its transaction: entries, the outbox, held-back counts. */
const AUDIT_TABLES = new Set<string>([TABLES.events, TABLES.intake, TABLES.coalesce]);

export function newLog(): TxLog {
  return { changed: new Map(), audited: false };
}

export function copyLog(log: TxLog): TxLog {
  return { changed: new Map(log.changed), audited: log.audited };
}

export function mutationWatcher(watch: MutationWatch): MutationWatcher {
  const audited = new Set(watch.auditedTables);
  const warned = new Set<string>();
  let missed: string[] = [];

  function report(message: string, key: string): void {
    // Bounded, for a dev server where nothing calls expectEveryMutationAudited().
    if (missed.length < 100) missed.push(message);

    if (watch.onMissing === 'throw') throw new AuditError(message);

    if (!warned.has(key)) {
      warned.add(key);
      console.warn(message);
    }
  }

  return {
    inTransaction(log, statement, stack) {
      for (const change of statement.changes) {
        if (change.verb === 'insert' && AUDIT_TABLES.has(change.table)) log.audited = true;
        if (audited.has(change.table) && !log.changed.has(change.table)) {
          log.changed.set(change.table, stack);
        }
      }
    },

    outsideTransaction(statement, stack) {
      for (const change of statement.changes) {
        if (!audited.has(change.table)) continue;

        report(
          `auditeur: ${change.table} was changed outside a transaction, so no audit entry can commit with it. Run the change in a transaction and log an event with its tx.\n${stack}`,
          `${change.table}\n${stack}`,
        );
      }
    },

    commit(log) {
      if (log.audited) return;

      for (const [table, stack] of log.changed) {
        report(
          `auditeur: a transaction changed ${table} and reached its commit with no audit entry. Log an event with the transaction's tx before it commits.\n${stack}`,
          `${table}\n${stack}`,
        );
      }
    },

    expectEveryMutationAudited() {
      const found = missed;

      missed = [];

      if (found.length > 0) {
        throw new AuditError(`Changes with no audit entry:\n\n${found.join('\n\n')}`);
      }
    },
  };
}

/** The stack of the caller, without the frames of libraries. */
export function stackHere(): string {
  // The first two lines are the message and this function.
  const lines = (new Error().stack ?? '').split('\n').slice(2);
  const app = lines.filter((line) => !/node_modules|node:internal|\(node:/.test(line));

  return (app.length > 0 ? app : lines).join('\n');
}

export interface Watched {
  watcher: MutationWatcher;
}

const WATCHED = new WeakMap<object, Watched>();

/**
 * Calls `hook` once per pool or client, however many adapters share it. The hook reads the
 * watcher from what it is given, so a later call only swaps the watcher.
 */
export function watchOnce(
  target: object,
  watcher: MutationWatcher,
  hook: (watched: Watched) => void,
): void {
  const known = WATCHED.get(target);

  if (known !== undefined) {
    known.watcher = watcher;

    return;
  }

  const watched = { watcher };

  WATCHED.set(target, watched);
  hook(watched);
}
