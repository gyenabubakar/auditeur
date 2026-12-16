import { AuditConfigError } from 'auditeur';
import type { DatabaseAdapter, MutationWatch } from 'auditeur';
import { namesFor } from '~/sql/names.ts';
import { mutationWatcher } from '~/watch/watcher.ts';
import type { PostgresDriver, SqlExecutor } from '~/executor.ts';
import type { Names } from '~/sql/names.ts';
import type { StorageSide } from '~/sql/schema.ts';
import type { MutationWatcher } from '~/watch/watcher.ts';
import * as delivery from './delivery.ts';
import { checkSchema, healthOf } from './health.ts';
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
  keyStore: NonNullable<DatabaseAdapter<Tx>['keyStore']>;
  /**
   * For tests, with `dev.auditedTables` set: throws, listing each change to an audited table
   * that had no audit entry in its transaction since the last call, with its stack.
   */
  expectEveryMutationAudited(): void;
}

/** A split-storage database was asked for what only the other one holds. */
export class WrongStorageSideError extends AuditConfigError {
  constructor(readonly side: StorageSide) {
    super(WRONG_SIDE[side]);
  }
}

const WRONG_SIDE: Record<StorageSide, string> = {
  log: 'This is the log database of split storage: it has no keys, no outbox and no coalescing counters, which live in the app database. Give this process both: the app database as database, and this one as storage.log.',
  app: 'This is the app database of split storage: it holds the outbox and the keys, and the log lives in the log database. Give this process both: this one as database, and the log database as storage.log.',
};

/**
 * The Postgres adapter, on any driver a binding wraps. Before its first write or seal it checks
 * the tables, and throws `AuditConfigError` listing what is wrong.
 */
export function postgresAdapter<Tx>(
  driver: PostgresDriver<Tx>,
  options: PostgresAdapterOptions = {},
): PostgresAdapter<Tx> {
  const n = namesFor(options.schema ?? null);
  let checkedStorage: StorageSide | null | undefined;
  let poolCheck: Promise<StorageSide | null> | undefined;
  let watcher: MutationWatcher | undefined;

  function ctx(exec: SqlExecutor): Ctx {
    return { exec, n };
  }

  // Transactions of the adapter's own, handed to the core as `tx` by `ownTransaction`.
  const owned = new WeakMap<object, SqlExecutor>();

  /** The transaction when there is one, else the pool. */
  function executorOf(tx: Tx | null | undefined): SqlExecutor {
    if (tx === null || tx === undefined) return driver.pool;

    return owned.get(tx as object) ?? driver.inTransaction(tx);
  }

  /**
   * Checks the tables once, and that this database holds `side`'s tables: with split storage,
   * the app database holds only the outbox, the keys and the coalescing counters. A write
   * passes its own transaction as `exec`, so the check never needs a second connection while
   * the app's transaction holds one.
   */
  async function ready(side: StorageSide, exec: SqlExecutor = driver.pool): Promise<void> {
    if (checkedStorage === undefined) {
      // A transaction checks on its own connection and never waits for a check that is
      // waiting for a free pool connection, which the app's transactions may all hold.
      if (exec === driver.pool) {
        poolCheck ??= checkTables(exec).finally(() => {
          poolCheck = undefined;
        });
        checkedStorage = await poolCheck;
      } else {
        checkedStorage = await checkTables(exec);
      }
    }

    if (checkedStorage !== null && checkedStorage !== side) {
      throw new WrongStorageSideError(checkedStorage);
    }
  }

  async function checkTables(exec: SqlExecutor): Promise<StorageSide | null> {
    const check = await checkSchema(ctx(exec));

    if (check.problems.length > 0) {
      throw new AuditConfigError(
        `Auditeur's tables are not ready:\n- ${check.problems.join('\n- ')}`,
      );
    }

    return check.storage;
  }

  /** The pool, once the tables are checked, so a missing table gives a clear error. */
  async function checkedPool(side: StorageSide = 'log'): Promise<Ctx> {
    await ready(side);

    return ctx(driver.pool);
  }

  async function inTransaction<T>(fn: (ctx: Ctx) => Promise<T>): Promise<T> {
    await ready('log');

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
      await ready('log', executorOf(tx));

      const seal = insertOptions?.seal === true;

      if (tx === null) return driver.transaction((exec) => insertEntries(ctx(exec), rows, seal));

      return insertEntries(ctx(executorOf(tx)), rows, seal);
    },

    ownTransaction: (fn) =>
      driver.transaction((exec) => {
        const own = {};

        owned.set(own, exec);

        return fn(own as Tx);
      }),

    getById: (tenantId, id) => getById(ctx(driver.pool), tenantId, id),

    scan: (tenantId, scanOptions) => scan(ctx(driver.pool), tenantId, scanOptions),

    query: async (tenantId, adapterQuery) => query(await checkedPool(), tenantId, adapterQuery),
    count: async (tenantId, filter) => count(await checkedPool(), tenantId, filter),
    actionsSince: async (since) => actionsSince(await checkedPool(), since),
    loggingStartedAt: async () => loggingStartedAt(await checkedPool()),

    subjectsByEmail: async (tenantId, emailHmacs) =>
      subjectsByEmail(await checkedPool(), tenantId, emailHmacs),

    async seal(tenantId, sealOptions) {
      await ready('log');

      return driver.transaction((exec) => sealPending(ctx(exec), tenantId, sealOptions.limit));
    },

    async pendingTenants(sealOptions) {
      await ready('log');

      return pendingTenants(ctx(driver.pool), sealOptions.limit);
    },

    health: () => healthOf(ctx(driver.pool)),

    now: (tx) => integrity.now(ctx(executorOf(tx))),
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
    async forgetKeys(tenantId, gone) {
      await ready('app');

      return driver.transaction((exec) => lifecycle.forgetKeys(ctx(exec), tenantId, gone));
    },
    async destroySubjectKeys(tenantId, subjectId) {
      await ready('app');

      return driver.transaction((exec) =>
        lifecycle.destroySubjectKeys(ctx(exec), tenantId, subjectId),
      );
    },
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
      await ready('app', executorOf(tx));

      return delivery.coalesce(ctx(executorOf(tx)), hit);
    },
    closedCoalesceWindows: async (windowOptions) =>
      delivery.closedWindows(await checkedPool('app'), windowOptions),
    async closeCoalesceWindow(request) {
      await ready('app');

      return delivery.closeWindow((fn) => driver.transaction((exec) => fn(ctx(exec))), request);
    },

    async insertIntake(tx, rows) {
      await ready('app', executorOf(tx));

      if (tx === null) return driver.transaction((exec) => delivery.insertIntake(ctx(exec), rows));

      return delivery.insertIntake(ctx(executorOf(tx)), rows);
    },
    intake: async (intakeOptions) => delivery.intake(await checkedPool('app'), intakeOptions.limit),
    deleteIntake: async (keys) => delivery.deleteIntake(await checkedPool('app'), keys),
    intakeHealth: async () => delivery.intakeHealth(await checkedPool('app')),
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

    keyStore: (kek, readWith = []) =>
      sqlKeyStore(
        {
          names: n,
          executor: (tx) => executorOf(tx as Tx | null),
          ready: (exec) => ready('app', exec),
        },
        { kek, readWith },
        options.keyStore,
      ),
  };
}
