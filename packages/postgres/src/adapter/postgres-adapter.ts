import { AuditConfigError } from 'auditeur';
import type { DatabaseAdapter, KeyStore, MutationWatch } from 'auditeur';
import { namesFor } from '~/sql/names.ts';
import { mutationWatcher } from '~/watch/watcher.ts';
import type { PostgresDriver, SqlExecutor } from '~/executor.ts';
import type { Names } from '~/sql/names.ts';
import type { MutationWatcher } from '~/watch/watcher.ts';
import * as delivery from './delivery.ts';
import { healthOf, schemaProblems } from './health.ts';
import { insertEntries, insertForwarded } from './insert.ts';
import * as integrity from './integrity.ts';
import { sqlKeyStore } from './key-store.ts';
import * as lifecycle from './lifecycle.ts';
import { actionsSince, count, loggingStartedAt, query, subjectsByEmail } from './query.ts';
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
  const n = namesFor(options.schema ?? null);
  let checked: Promise<void> | undefined;
  let watcher: MutationWatcher | undefined;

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

  /** The pool, once the tables are checked, so a missing table gives a clear error. */
  async function checkedPool(): Promise<Ctx> {
    await ready();

    return ctx(driver.pool);
  }

  async function inTransaction<T>(fn: (ctx: Ctx) => Promise<T>): Promise<T> {
    await ready();

    return driver.transaction((exec) => fn(ctx(exec)));
  }

  function watching(): Pick<PostgresAdapter<Tx>, 'watchMutations'> {
    if (driver.watchMutations === undefined) return {};

    return {
      watchMutations(watch: MutationWatch) {
        watcher = mutationWatcher(watch);
        driver.watchMutations!(watcher);
      },
    };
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

    query: async (tenantId, adapterQuery) => query(await checkedPool(), tenantId, adapterQuery),
    count: async (tenantId, filter) => count(await checkedPool(), tenantId, filter),
    actionsSince: async (since) => actionsSince(await checkedPool(), since),
    loggingStartedAt: async () => loggingStartedAt(await checkedPool()),

    subjectsByEmail: async (tenantId, emailHmacs) =>
      subjectsByEmail(await checkedPool(), tenantId, emailHmacs),

    async seal(tenantId, sealOptions) {
      await ready();

      return driver.transaction((exec) => sealPending(ctx(exec), tenantId, sealOptions.limit));
    },

    async pendingTenants(sealOptions) {
      await ready();

      return pendingTenants(ctx(driver.pool), sealOptions.limit);
    },

    health: () => healthOf(ctx(driver.pool)),

    now: () => integrity.now(ctx(driver.pool)),
    chain: async (tenantId, chainOptions) =>
      integrity.chain(await checkedPool(), tenantId, chainOptions),
    head: async (tenantId) => integrity.head(await checkedPool(), tenantId),
    unsealed: async (tenantId, unsealedOptions) =>
      integrity.unsealed(await checkedPool(), tenantId, unsealedOptions.limit),
    insertCheckpoint: async (checkpoint) =>
      integrity.insertCheckpoint(await checkedPool(), checkpoint),
    checkpoints: async (tenantId, range) =>
      integrity.checkpoints(await checkedPool(), tenantId, range),
    latestCheckpoint: async (tenantId) => integrity.latestCheckpoint(await checkedPool(), tenantId),
    checkpointsDue: async (due) => integrity.checkpointsDue(await checkedPool(), due),
    insertAnchorReceipt: async (receipt) =>
      integrity.insertAnchorReceipt(await checkedPool(), receipt),
    unanchored: async (anchor, listOptions) =>
      integrity.unanchored(await checkedPool(), anchor, listOptions.limit),
    anchorLag: async (anchor) => integrity.anchorLag(await checkedPool(), anchor),

    placeHold: (request) => lifecycle.placeHold(inTransaction, request),
    releaseHold: (request) => lifecycle.releaseHold(inTransaction, request),
    holds: async (tenantId, holdOptions) =>
      lifecycle.holds(await checkedPool(), tenantId, holdOptions.active),
    erase: (request) => lifecycle.erase(inTransaction, request),
    redact: (request) => lifecycle.redact(inTransaction, request),
    subjectEntries: async (tenantId, subjectId, pageOptions) =>
      lifecycle.subjectEntries(await checkedPool(), { tenantId, subjectId, ...pageOptions }),
    planPurge: async (request) => lifecycle.planPurge(await checkedPool(), request),
    purge: (request) => lifecycle.purge(inTransaction, request),
    cleanUpPurges: (request) => lifecycle.cleanUpPurges(inTransaction, request),
    purgeRecords: async (tenantId) => lifecycle.purgeRecords(await checkedPool(), tenantId),
    tierCounts: async (tenantId) => lifecycle.tierCounts(await checkedPool(), tenantId),
    uncertifiedErasures: async (listOptions) =>
      lifecycle.uncertifiedErasures(await checkedPool(), listOptions.limit),
    insertCertificate: async (certificate) =>
      lifecycle.insertCertificate(await checkedPool(), certificate),
    certificate: async (tenantId, eventId) =>
      lifecycle.certificate(await checkedPool(), tenantId, eventId),

    createStream: (request) => delivery.createStream(inTransaction, request),
    updateStream: (request) => delivery.updateStream(inTransaction, request),
    deleteStream: (request) => delivery.deleteStream(inTransaction, request),
    streams: async (tenantId) => delivery.streams(await checkedPool(), tenantId),
    claimStreams: async (claim) => delivery.claimStreams(await checkedPool(), claim),
    streamDelivered: async (delivered) => delivery.streamDelivered(await checkedPool(), delivered),
    streamFailed: (failed) => delivery.streamFailed(inTransaction, failed),
    streamLag: async (limit) => delivery.streamLag(await checkedPool(), limit),
    tenants: async (tenantOptions) => delivery.tenants(await checkedPool(), tenantOptions),
    alertState: async (tenantId, ruleId) =>
      delivery.alertState(await checkedPool(), tenantId, ruleId),
    setAlertState: async (state) => delivery.setAlertState(await checkedPool(), state),

    async coalesce(tx, hit) {
      await ready();

      return delivery.coalesce(tx === null ? ctx(driver.pool) : ctx(driver.inTransaction(tx)), hit);
    },
    closedCoalesceWindows: async (windowOptions) =>
      delivery.closedWindows(await checkedPool(), windowOptions),
    closeCoalesceWindow: (request) => delivery.closeWindow(inTransaction, request),

    async insertIntake(tx, rows) {
      await ready();

      if (tx === null) return driver.transaction((exec) => delivery.insertIntake(ctx(exec), rows));

      return delivery.insertIntake(ctx(driver.inTransaction(tx)), rows);
    },
    intake: async (intakeOptions) => delivery.intake(await checkedPool(), intakeOptions.limit),
    deleteIntake: async (keys) => delivery.deleteIntake(await checkedPool(), keys),
    insertForwarded: (rows) => inTransaction((c) => insertForwarded(c, rows)),

    ...watching(),

    expectEveryMutationAudited() {
      if (watcher === undefined) {
        throw new AuditConfigError(
          'expectEveryMutationAudited() needs auditeur() with dev.auditedTables on this adapter',
        );
      }

      watcher.expectEveryMutationAudited();
    },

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
