import { AuditConfigError } from '~/errors.ts';
import type { DatabaseAdapter } from '~/adapter.ts';
import * as delivery from './delivery.ts';
import { contextOf } from './dialect.ts';
import { checkSchema, healthOf } from './health.ts';
import { insertEntries, insertForwarded } from './insert.ts';
import * as integrity from './integrity.ts';
import { sqlKeyStore } from './key-store.ts';
import * as lifecycle from './lifecycle.ts';
import { actionsSince, count, loggingStartedAt, query, subjectsByEmail } from './query.ts';
import { getById, pendingTenants, scan } from './read.ts';
import { sealPending } from './seal.ts';
import type { Ctx, SqlDialect } from './dialect.ts';
import type { SqlDriver, SqlExecutor } from './executor.ts';
import type { SchemaCheck } from './health.ts';
import type { SqlKeyStoreOptions } from './key-store.ts';
import type { StorageSide } from './tables.ts';

export interface SqlAdapterOptions {
  /** Options of the key store used with `keys: { kek }`. */
  keyStore?: SqlKeyStoreOptions;
}

export interface SqlAdapter<Tx> extends DatabaseAdapter<Tx> {
  keyStore: NonNullable<DatabaseAdapter<Tx>['keyStore']>;
  /** What the database holds, and what is wrong with its tables. */
  checkSchema(): Promise<SchemaCheck>;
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
 * The adapter of a SQL database, on any driver a binding wraps. Before its first write or seal
 * it checks the tables, and throws `AuditConfigError` listing what is wrong.
 */
export function sqlAdapter<Tx>(
  driver: SqlDriver<Tx>,
  dialect: SqlDialect,
  options: SqlAdapterOptions = {},
): SqlAdapter<Tx> {
  let checkedStorage: StorageSide | null | undefined;
  let poolCheck: Promise<StorageSide | null> | undefined;

  function ctx(exec: SqlExecutor): Ctx {
    return contextOf(dialect, exec);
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

  function transactionIn(side: StorageSide): lifecycle.InTransaction {
    return async (fn) => {
      await ready(side);

      return driver.transaction((exec) => fn(ctx(exec)));
    };
  }

  const inLog = transactionIn('log');
  const inApp = transactionIn('app');

  return {
    capabilities: {
      transactions: 'interactive',
      sealing: 'both',
      maxBatch: null,
      ...(dialect.singleWriter === true ? { singleWriter: true } : {}),
    },

    async insert(tx, rows, insertOptions) {
      const seal = insertOptions?.seal === true;

      if (tx === null) return inLog((own) => insertEntries(own, rows, seal));

      const exec = executorOf(tx);

      await ready('log', exec);

      return insertEntries(ctx(exec), rows, seal);
    },

    ownTransaction: (fn) =>
      driver.transaction((exec) => {
        const own = {};

        owned.set(own, exec);

        return fn(own as Tx);
      }),

    getById: async (tenantId, id) => getById(await checkedPool(), tenantId, id),
    scan: async (tenantId, scanOptions) => scan(await checkedPool(), tenantId, scanOptions),

    query: async (tenantId, adapterQuery) => query(await checkedPool(), tenantId, adapterQuery),
    count: async (tenantId, filter) => count(await checkedPool(), tenantId, filter),
    actionsSince: async (since) => actionsSince(await checkedPool(), since),
    loggingStartedAt: async () => loggingStartedAt(await checkedPool()),

    subjectsByEmail: async (tenantId, emailHmacs) =>
      subjectsByEmail(await checkedPool(), tenantId, emailHmacs),

    seal: (tenantId, sealOptions) => inLog((own) => sealPending(own, tenantId, sealOptions.limit)),
    pendingTenants: async (sealOptions) => pendingTenants(await checkedPool(), sealOptions.limit),

    checkSchema: () => checkSchema(ctx(driver.pool)),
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

    placeHold: (request) => lifecycle.placeHold(inLog, request),
    releaseHold: (request) => lifecycle.releaseHold(inLog, request),
    holds: async (tenantId, holdOptions) =>
      lifecycle.holds(await checkedPool(), tenantId, holdOptions.active),
    erase: (request) => lifecycle.erase(inLog, request),
    redact: (request) => lifecycle.redact(inLog, request),
    subjectEntries: async (tenantId, subjectId, pageOptions) =>
      lifecycle.subjectEntries(await checkedPool(), { tenantId, subjectId, ...pageOptions }),
    planPurge: async (request) => lifecycle.planPurge(await checkedPool(), request),
    purge: (request) => lifecycle.purge(inLog, request),
    cleanUpPurges: (request) => lifecycle.cleanUpPurges(inLog, request, dialect.deadlockCode),
    forgetKeys: (tenantId, gone) => inApp((own) => lifecycle.forgetKeys(own, tenantId, gone)),
    destroySubjectKeys: (tenantId, subjectId) =>
      inApp((own) => lifecycle.destroySubjectKeys(own, tenantId, subjectId)),
    purgeRecords: async (tenantId) => lifecycle.purgeRecords(await checkedPool(), tenantId),
    tierCounts: async (tenantId) => lifecycle.tierCounts(await checkedPool(), tenantId),
    uncertifiedErasures: async (listOptions) =>
      lifecycle.uncertifiedErasures(await checkedPool(), listOptions.limit),
    insertCertificate: async (certificate) =>
      lifecycle.insertCertificate(await checkedPool(), certificate),
    certificate: async (tenantId, eventId) =>
      lifecycle.certificate(await checkedPool(), tenantId, eventId),

    createStream: (request) => delivery.createStream(inLog, request),
    updateStream: (request) => delivery.updateStream(inLog, request),
    deleteStream: (request) => delivery.deleteStream(inLog, request),
    streams: async (tenantId) => delivery.streams(await checkedPool(), tenantId),
    claimStreams: (claim) => inLog((own) => delivery.claimStreams(own, claim)),
    streamDelivered: async (delivered) => delivery.streamDelivered(await checkedPool(), delivered),
    streamFailed: (failed) => delivery.streamFailed(inLog, failed),
    streamLag: async (limit) => delivery.streamLag(await checkedPool(), limit),
    tenants: async (tenantOptions) => delivery.tenants(await checkedPool(), tenantOptions),
    alertState: async (tenantId, ruleId) =>
      delivery.alertState(await checkedPool(), tenantId, ruleId),
    setAlertState: async (state) => delivery.setAlertState(await checkedPool(), state),

    async coalesce(tx, hit) {
      if (tx === null) return inApp((own) => delivery.coalesce(own, hit));

      const exec = executorOf(tx);

      await ready('app', exec);

      return delivery.coalesce(ctx(exec), hit);
    },
    closedCoalesceWindows: async (windowOptions) =>
      delivery.closedWindows(await checkedPool('app'), windowOptions),
    closeCoalesceWindow: (request) => delivery.closeWindow(inApp, request),

    async insertIntake(tx, rows) {
      if (tx === null) return inApp((own) => delivery.insertIntake(own, rows));

      const exec = executorOf(tx);

      await ready('app', exec);

      return delivery.insertIntake(ctx(exec), rows);
    },
    intake: async (intakeOptions) => delivery.intake(await checkedPool('app'), intakeOptions.limit),
    deleteIntake: async (keys) => delivery.deleteIntake(await checkedPool('app'), keys),
    intakeHealth: async () => delivery.intakeHealth(await checkedPool('app')),
    insertForwarded: (rows) => inLog((own) => insertForwarded(own, rows)),

    keyStore: (kek, readWith = []) =>
      sqlKeyStore(
        {
          async context(tx) {
            const exec = executorOf(tx as Tx | null);

            await ready('app', exec);

            return ctx(exec);
          },
        },
        { kek, readWith },
        options.keyStore,
      ),
  };
}
