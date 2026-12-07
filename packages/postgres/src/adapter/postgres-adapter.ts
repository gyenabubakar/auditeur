import { AuditConfigError } from 'auditeur';
import type { DatabaseAdapter, KeyStore } from 'auditeur';
import { namesFor } from '~/sql/names.ts';
import type { PostgresDriver, SqlExecutor } from '~/executor.ts';
import type { Names } from '~/sql/names.ts';
import { healthOf, schemaProblems } from './health.ts';
import { insertEntries } from './insert.ts';
import { sqlKeyStore } from './key-store.ts';
import { getById, pendingTenants, scan } from './read.ts';
import { sealPending } from './seal.ts';
import type { SqlKeyStoreOptions } from './key-store.ts';
import type { Ctx } from './sql.ts';

export interface PostgresAdapterOptions {
  /**
   * The Postgres schema of Auditeur's tables, such as `audit`. By default, unqualified names
   * found through the connection's `search_path`.
   */
  schema?: string;
  /** Options of the key store used with `keys: { kek }`. */
  keyStore?: SqlKeyStoreOptions;
}

export interface PostgresAdapter<Tx> extends DatabaseAdapter<Tx> {
  readonly names: Names;
  keyStore(kek: Parameters<NonNullable<DatabaseAdapter<Tx>['keyStore']>>[0]): KeyStore<Tx>;
}

/**
 * The Postgres adapter, on any driver a binding wraps. Before its first write or seal it checks
 * the tables, and throws `AuditConfigError` listing what is wrong.
 */
export function postgresAdapter<Tx>(
  driver: PostgresDriver<Tx>,
  options: PostgresAdapterOptions = {},
): PostgresAdapter<Tx> {
  const n = namesFor(options.schema ?? null);
  let checked: Promise<void> | undefined;

  function ctx(exec: SqlExecutor): Ctx {
    return { exec, n };
  }

  function ready(): Promise<void> {
    checked ??= schemaProblems(ctx(driver.pool)).then((problems) => {
      if (problems.length > 0) {
        throw new AuditConfigError(`Auditeur's tables are not ready:\n- ${problems.join('\n- ')}`);
      }
    });
    // Check again next time, after the tables may have been fixed.
    checked.catch(() => {
      checked = undefined;
    });

    return checked;
  }

  return {
    names: n,
    capabilities: { transactions: 'interactive', sealing: 'both', maxBatch: null },

    async insert(tx, rows, insertOptions) {
      await ready();

      const seal = insertOptions?.seal === true;

      if (tx === null) return driver.transaction((exec) => insertEntries(ctx(exec), rows, seal));

      return insertEntries(ctx(driver.inTransaction(tx)), rows, seal);
    },

    getById: (tenantId, id) => getById(ctx(driver.pool), tenantId, id),

    scan: (tenantId, scanOptions) => scan(ctx(driver.pool), tenantId, scanOptions),

    async seal(tenantId, sealOptions) {
      await ready();

      return driver.transaction((exec) => sealPending(ctx(exec), tenantId, sealOptions.limit));
    },

    async pendingTenants(sealOptions) {
      await ready();

      return pendingTenants(ctx(driver.pool), sealOptions.limit);
    },

    health: () => healthOf(ctx(driver.pool)),

    keyStore: (kek) =>
      sqlKeyStore(
        {
          names: n,
          executor: (tx) => (tx === null ? driver.pool : driver.inTransaction(tx as Tx)),
        },
        kek,
        options.keyStore,
      ),
  };
}
