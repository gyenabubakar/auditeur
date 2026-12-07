import type { StoredEntry } from '~/adapter.ts';

/** A transaction of the memory adapter. Get one from `adapter.transaction()`. */
export class MemoryTx {
  state: 'open' | 'committed' | 'rolled back' = 'open';
  readonly rows: StoredEntry[] = [];
  readonly reserved: string[] = [];
  /** Tenants whose chain head this transaction holds, as an inline writer does in Postgres. */
  readonly heldTenants = new Set<string>();
  /** Releases the held chain heads. Run when the transaction ends, either way. */
  readonly releases: (() => void)[] = [];
  /** Undo steps for what this transaction changed outside its rows: keys, chain heads. */
  readonly onRollback: (() => void)[] = [];
  readonly finished: Promise<void>;
  finish!: () => void;

  constructor() {
    this.finished = new Promise((resolve) => {
      this.finish = resolve;
    });
  }
}
