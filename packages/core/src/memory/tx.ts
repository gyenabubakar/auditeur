import { AuditAdapterError } from '~/errors.ts';
import type { DirectoryEntry, IntakeEntry, StoredEntry, SubjectRef } from '~/adapter.ts';

/** A transaction of the memory adapter. Get one from `adapter.transaction()`. */
export class MemoryTx {
  state: 'open' | 'committed' | 'rolled back' = 'open';
  readonly rows: StoredEntry[] = [];
  readonly reserved: string[] = [];
  /** Each new row's directory entries, by entry key: stored if the row commits. */
  readonly directories = new Map<string, readonly DirectoryEntry[]>();
  /** The subjects each new entry mentions, by `tenant \0 id`. */
  readonly refs = new Map<string, readonly SubjectRef[]>();
  /** Entries written to the outbox, kept when it commits. */
  readonly intake: IntakeEntry[] = [];
  /** Tenants whose chain head this transaction holds, as an inline writer does in Postgres. */
  readonly heldTenants = new Set<string>();
  /** Releases the held chain heads. Run when the transaction ends, either way. */
  readonly releases: (() => void)[] = [];
  /** Undo steps for what this transaction changed outside its rows: keys, chain heads. */
  readonly onRollback: (() => void)[] = [];
  /** The transactions this one waits for now, once per wait. */
  readonly waitingFor: MemoryTx[] = [];
  readonly finished: Promise<void>;
  finish!: () => void;

  constructor() {
    this.finished = new Promise((resolve) => {
      this.finish = resolve;
    });
  }
}

/**
 * Waits for `done` while `waiter` waits on `holders`, as Postgres makes a transaction wait on
 * another's lock. When one of `holders` already waits for `waiter`, neither could ever go on:
 * throws at once, as Postgres aborts one of them with a deadlock error.
 */
export async function waitFor(
  waiter: MemoryTx | null,
  holders: MemoryTx[],
  done: Promise<unknown>,
): Promise<void> {
  if (waiter === null) {
    await done;

    return;
  }

  refuseDeadlock(waiter, holders);
  waiter.waitingFor.push(...holders);

  try {
    await done;
  } finally {
    for (const holder of holders) waiter.waitingFor.splice(waiter.waitingFor.indexOf(holder), 1);
  }
}

/** Throws when one of `holders` already waits, directly or not, for `waiter`. */
export function refuseDeadlock(waiter: MemoryTx | null, holders: MemoryTx[]): void {
  if (waiter !== null && holders.some((holder) => waitsFor(holder, waiter, new Set()))) {
    throw new AuditAdapterError(
      'Deadlock: this transaction and another one wait for each other. Retry the transaction.',
    );
  }
}

function waitsFor(tx: MemoryTx, target: MemoryTx, seen: Set<MemoryTx>): boolean {
  if (tx === target) return true;

  if (seen.has(tx)) return false;

  seen.add(tx);

  return tx.waitingFor.some((next) => waitsFor(next, target, seen));
}
