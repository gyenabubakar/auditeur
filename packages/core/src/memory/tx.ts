import type { StoredEntry } from '~/adapter.ts';

/** A transaction of the memory adapter. Get one from `adapter.transaction()`. */
export class MemoryTx {
  state: 'open' | 'committed' | 'rolled back' = 'open';
  readonly rows: StoredEntry[] = [];
  readonly reserved: string[] = [];
  /** Entries to seal when the transaction commits (inline sealing). */
  readonly sealOnCommit: StoredEntry[] = [];
  /** Undo steps for what the key store created in this transaction. */
  readonly onRollback: (() => void)[] = [];
  readonly finished: Promise<void>;
  finish!: () => void;

  constructor() {
    this.finished = new Promise((resolve) => {
      this.finish = resolve;
    });
  }
}
