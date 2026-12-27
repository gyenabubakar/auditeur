import type { SqlDriver } from 'auditeur/sql';
import type { MutationWatcher } from '~/watch/watcher.ts';

export interface PostgresDriver<Tx> extends SqlDriver<Tx> {
  /**
   * Dev only: shows the watcher every statement the app runs on this driver's pool, in and out
   * of transactions, Auditeur's own included. A driver that cannot leaves it out.
   */
  watchMutations?(watcher: MutationWatcher): void;
}
