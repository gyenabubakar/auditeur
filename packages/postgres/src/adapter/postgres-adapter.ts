import { AuditConfigError } from 'auditeur';
import { sqlAdapter } from 'auditeur/sql';
import type { DatabaseAdapter, MutationWatch } from 'auditeur';
import type { SqlAdapter, SqlAdapterOptions } from 'auditeur/sql';
import { namesFor } from '~/sql/names.ts';
import { mutationWatcher } from '~/watch/watcher.ts';
import type { PostgresDriver } from '~/executor.ts';
import type { Names } from '~/sql/names.ts';
import type { MutationWatcher } from '~/watch/watcher.ts';
import { postgresDialect } from './postgres-dialect.ts';

export interface PostgresAdapterOptions extends SqlAdapterOptions {
  /**
   * The Postgres schema of Auditeur's tables, such as `audit`. By default, unqualified names
   * found through the connection's `search_path`.
   */
  schema?: string;
}

export interface PostgresAdapter<Tx> extends SqlAdapter<Tx> {
  readonly names: Names;
  /**
   * For tests, with `dev.auditedTables` set: throws, listing each change to an audited table
   * that had no audit entry in its transaction since the last call, with its stack.
   */
  expectEveryMutationAudited(): void;
}

/**
 * The Postgres adapter, on any driver a binding wraps. Before its first write or seal it checks
 * the tables, and throws `AuditConfigError` listing what is wrong.
 */
export function postgresAdapter<Tx>(
  driver: PostgresDriver<Tx>,
  options: PostgresAdapterOptions = {},
): PostgresAdapter<Tx> {
  const { schema, ...adapterOptions } = options;
  const names = namesFor(schema ?? null);
  let watcher: MutationWatcher | undefined;

  function watching(): Pick<DatabaseAdapter<Tx>, 'watchMutations'> {
    if (driver.watchMutations === undefined) return {};

    return {
      watchMutations(watch: MutationWatch) {
        watcher = mutationWatcher(watch);
        driver.watchMutations!(watcher);
      },
    };
  }

  return {
    ...sqlAdapter(driver, postgresDialect(names), adapterOptions),
    names,
    ...watching(),

    expectEveryMutationAudited() {
      if (watcher === undefined) {
        throw new AuditConfigError(
          'expectEveryMutationAudited() needs auditeur() with dev.auditedTables on this adapter',
        );
      }

      watcher.expectEveryMutationAudited();
    },
  };
}
