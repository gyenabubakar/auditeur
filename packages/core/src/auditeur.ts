import { currentStore, newStore, runInContext } from './context.ts';
import { importKek } from './crypto.ts';
import { decodeEntry } from './decode.ts';
import { AuditAdapterError, AuditConfigError, AuditError, AuditValidationError } from './errors.ts';
import { bindEvent } from './events/index.ts';
import {
  checkpointTenant,
  checkSigningOptions,
  DEFAULT_CHECKPOINTS,
  exportBundle,
  keyringOf,
  publishToAnchors,
  verifyChain,
} from './integrity/index.ts';
import { certifyErasures } from './integrity/records.ts';
import {
  checkRetention,
  cleanUpPurges,
  erase,
  erasureCertificate,
  exportForSubject,
  LIFECYCLE_EVENTS,
  listHolds,
  placeHold,
  purge,
  redact,
  releaseHold,
  retentionReport,
} from './lifecycle/index.ts';
import { build, prepare } from './pipeline/index.ts';
import { unmarkedFields } from './pipeline/unmarked.ts';
import {
  AuditLogExported,
  AuditLogViewed,
  exportLines,
  INTERNAL_EVENTS,
  loggedFilter,
  normalizeFilter,
  prepareRead,
  readPage,
} from './query/index.ts';
import { sha256Hex } from './seal-hash.ts';
import { ulid } from './ulid.ts';
import type {
  AdapterCapabilities,
  DatabaseAdapter,
  ErasureCertificate,
  ErasureReceipt,
  Hold,
  InsertResult,
  KeyStore,
  Recorded,
  SealResult,
} from './adapter.ts';
import type { JsonObject } from './canonicalize.ts';
import type { ContextStore } from './context.ts';
import type {
  AuditContext,
  AuditEvent,
  DenyInput,
  EventDef,
  EventHandle,
  EventRunner,
  LogInput,
  StagedEntry,
  StageInput,
} from './events/index.ts';
import type {
  Anchor,
  CheckpointPolicy,
  ExportBundleOptions,
  Jwks,
  Keyring,
  SigningOptions,
  VerifyOptions,
  VerifyReport,
} from './integrity/index.ts';
import type {
  CertificateOptions,
  CleanUpOptions,
  EraseOptions,
  HoldOptions,
  HoldsOptions,
  LifecycleDeps,
  PurgeOptions,
  PurgeReport,
  RedactOptions,
  RedactReceipt,
  ReleaseOptions,
  RetentionOptions,
  RetentionReport,
  SubjectExportOptions,
} from './lifecycle/index.ts';
import type { Built, Prepared, PrepareRequest, Resolvers } from './pipeline/index.ts';
import type {
  Authorize,
  ExportOptions,
  PreparedRead,
  QueryOptions,
  QueryPage,
  ReadDeps,
} from './query/index.ts';
import type { AuditEntry } from './types.ts';

export interface KekOptions {
  /** 32 random bytes in base64url. Generate one with `generateKek()`. */
  kek: string;
  /** Names the KEK, so it can be rotated later. Defaults to `kek_1`. */
  kekId?: string;
}

export interface AuditeurOptions<Tx> extends Resolvers {
  database: DatabaseAdapter<Tx>;
  /** Every event this instance writes (ADR 002). */
  events: readonly EventHandle[];
  /** The KEK, for a key store in the same database, or a key store of your own. */
  keys: KekOptions | KeyStore<Tx>;
  tenant?: TenantOptions;
  /**
   * `deferred` (the default): entries are sealed after they commit, by `seal()` or
   * `startSealer()`. `inline`: each write seals its entries before its transaction commits.
   * No unsealed window, but writes for one tenant run one at a time (ADR 009).
   */
  sealing?: SealingMode;
  /**
   * Signs checkpoints of each tenant's chain, so a rewritten chain needs the private key, not
   * just database access. Without it, the log is unsigned and `health()` says so.
   */
  signing?: SigningOptions;
  /** When the sealer signs a checkpoint. Defaults to every 1000 entries or 5 minutes. */
  checkpoints?: Partial<CheckpointPolicy>;
  /**
   * Places outside the database that keep a copy of every checkpoint, so even whoever holds
   * the database and the signing key cannot rewrite what was already sent out.
   */
  anchors?: readonly Anchor[];
  /**
   * Who may read the log, and what they see decrypted. Runs inside every `query()` and
   * `export()`. Without it, every read is allowed: personal data decrypted, `sensitive()`
   * values masked, and only the reader's own tenant.
   */
  authorize?: Authorize;
  /**
   * How long each tier keeps its entries; `purge()` deletes what is past it. Without it,
   * nothing is ever deleted, and the instance warns once: a period nobody chose is hard to
   * defend.
   */
  retention?: RetentionOptions;
  /**
   * Development checks, such as a warning when a field that looks like an email, an IP or a
   * token is stored with no privacy marker. Off unless you pass `true`; nothing reads NODE_ENV.
   */
  dev?: boolean;
}

export type SealingMode = 'deferred' | 'inline';

export interface SealRunOptions {
  /** The most entries to seal per tenant in this run. Defaults to 1000. */
  limit?: number;
  /** Seal this tenant only. By default, every tenant with unsealed entries. */
  tenantId?: string;
}

export interface SealRun {
  sealed: number;
  /** Tenants that had entries sealed. */
  tenants: number;
  /** `true` when entries may be left that this run's limits did not reach. */
  more: boolean;
  /** Checkpoints signed in this run: only an instance with `signing.current` signs. */
  checkpoints: number;
  /** Checkpoint copies sent to anchors in this run. */
  anchored: number;
  /** Erasure certificates signed in this run. */
  certificates: number;
  /** Anchors that failed. They never fail the run: the copies are retried on the next one. */
  anchorErrors: Error[];
}

export interface SealerOptions extends Omit<SealRunOptions, 'tenantId'> {
  /** How long to wait after a run that left nothing behind. Defaults to 1000 ms. */
  intervalMs?: number;
  /** Called when a run fails; the sealer keeps going. Defaults to `console.error`. */
  onError?: (error: unknown) => void;
}

export interface Sealer {
  /** Stops the loop and waits for the run in progress, if any. */
  stop(): Promise<void>;
}

export interface Health {
  sealing: SealingMode;
  /** Committed entries that are not sealed yet: they are not tamper-evident yet. */
  pending: number;
  /** How long the oldest unsealed entry has waited. Alert when it passes about 60 s. */
  oldestPendingMs: number | null;
  /** What is wrong with the database tables. Empty when they are fine. */
  problems: string[];
  /** `false` when this instance knows no signing key: checkpoints cannot be made or checked. */
  signed: boolean;
  /** How far each configured anchor is behind. */
  anchors: AnchorHealth[];
  /** What weakens the proof without being broken, such as having no anchor. */
  warnings: string[];
}

export interface AnchorHealth {
  name: string;
  /** Checkpoints not copied to this anchor yet. */
  behind: number;
  /** How long the oldest of them has waited. */
  oldestMs: number | null;
}

export interface TenantOptions {
  /** Used when neither the input nor the context names a tenant. */
  default?: string;
}

export interface LinkedInput<Tx> {
  tx: Tx;
  cause: StagedEntry;
  effects: StagedEntry[];
}

export interface BatchInput<Tx> {
  tx: Tx;
  entries: StagedEntry[];
}

/** The write methods, with a context bound in. */
export interface AuditWriter<Tx> {
  log<D extends EventDef>(event: AuditEvent<D>, input: LogInput<D, Tx>): Promise<AuditEntry>;
  deny<D extends EventDef>(event: AuditEvent<D>, input: DenyInput<D>): Promise<AuditEntry>;
  stage<D extends EventDef>(event: AuditEvent<D>, input: StageInput<D>): Promise<StagedEntry>;
  /** Writes a cause and its effects in one insert. Each effect's `causedBy` is the cause's id. */
  logLinked(input: LinkedInput<Tx>): Promise<AuditEntry[]>;
  /** Writes entries in one insert, all or none, with a shared `batchId`. */
  logBatch(input: BatchInput<Tx>): Promise<AuditEntry[]>;
}

export interface Auditeur<Tx> extends AuditWriter<Tx> {
  readonly database: DatabaseAdapter<Tx>;
  readonly context: {
    /** Runs `fn` with this context; calls inside it inherit the tenant, actor and so on. */
    run<R>(context: AuditContext, fn: () => R): R;
    get(): AuditContext | undefined;
  };
  /** The write methods with a fixed context, for code where async context does not carry over. */
  bind(context: AuditContext): AuditWriter<Tx>;
  /** Seals unsealed entries once. Call it from a cron job when nothing can run in the background. */
  seal(options?: SealRunOptions): Promise<SealRun>;
  /** Seals in a loop, for long-running servers. */
  startSealer(options?: SealerOptions): Sealer;
  health(): Promise<Health>;
  /** Checks one tenant's chain, checkpoints and, with `anchors: true`, the anchors' copies. */
  verify(options: VerifyOptions): Promise<VerifyReport>;
  /** A range of the chain as NDJSON lines anyone can check with `verifyBundle()`. */
  exportBundle(options: ExportBundleOptions): AsyncIterable<string>;
  /** Every public signing key, as a JWKS document the app may publish. */
  publicKeys(): Promise<Jwks>;
  /**
   * One page of a tenant's entries that match a filter, decrypted as `authorize` allows.
   * Logged as `audit_log.viewed`: once per reader and filter per 10 minutes.
   */
  query(options?: QueryOptions): Promise<QueryPage>;
  /** The matching entries as CSV or NDJSON, streamed. Logged as `audit_log.exported`. */
  export(options: ExportOptions): AsyncIterable<string>;
  /** Places a legal hold: erase, redact and purge leave what it covers alone until released. */
  hold(options: HoldOptions): Promise<Hold>;
  release(options: ReleaseOptions): Promise<Hold>;
  holds(options?: HoldsOptions): Promise<Hold[]>;
  /** Makes a person's personal data unreadable in every entry, at once. */
  erase(options: EraseOptions): Promise<ErasureReceipt>;
  /** Makes one entry's `sensitive()` values unreadable. */
  redact(options: RedactOptions): Promise<RedactReceipt>;
  /** Deletes entries past their retention, with a signed record per tier. Run it as a job. */
  purge(options?: PurgeOptions): Promise<PurgeReport>;
  /**
   * Finishes the cleanup after purges run with `cleanUp: false`, or cut short. Returns how many
   * purges it finished.
   */
  cleanUpPurges(options?: CleanUpOptions): Promise<number>;
  /** The signed certificate of an erasure, or `null` until the sealer has signed it. */
  erasureCertificate(options: CertificateOptions): Promise<ErasureCertificate | null>;
  retentionReport(options?: { tenantId?: string }): Promise<RetentionReport>;
  /** Everything about one person, as JSON, for their access request. */
  exportForSubject(options: SubjectExportOptions): AsyncIterable<string>;
}

const DEFAULT_SEAL_LIMIT = 1000;
const DEFAULT_SEAL_INTERVAL_MS = 1000;
const READ_LOG_WINDOW_MS = 10 * 60_000;
const NO_RETENTION =
  'No retention option, so no entry is ever deleted. Choose how long each tier keeps its entries.';

/** What an `audit_log.*` entry about a read holds. */
interface ReadRecord {
  metadata: JsonObject;
  idempotencyKey?: string;
}

interface Staged extends StagedEntry {
  readonly prepared: Prepared;
}

const STAGED = new WeakSet<StagedEntry>();

export function auditeur<Tx>(options: AuditeurOptions<Tx>): Auditeur<Tx> {
  return createInstance(options, false);
}

/**
 * Builds an instance. `replaceable` instances (from `createTestAudit`) take over their events,
 * so each test can use a fresh one.
 */
export function createInstance<Tx>(
  options: AuditeurOptions<Tx>,
  replaceable: boolean,
): Auditeur<Tx> {
  const { database } = options;
  checkRetention(options.retention, options.events);

  // Said once, by the sealer, which every setup runs: not by every short-lived instance.
  let retentionWarned = options.retention !== undefined || replaceable;

  const events = registerEvents([...options.events, ...INTERNAL_EVENTS, ...LIFECYCLE_EVENTS]);
  const byAction = new Map([...events].map((event) => [event.action, event]));
  const capabilities = database.capabilities;
  const sealing = options.sealing ?? 'deferred';

  let keyStorePromise: Promise<KeyStore<unknown>> | undefined;

  let keyringPromise: Promise<Keyring> | undefined;
  const anchors = options.anchors ?? [];
  const policy: CheckpointPolicy = { ...DEFAULT_CHECKPOINTS, ...options.checkpoints };

  checkKeys(options);
  checkSealing(sealing, capabilities);
  checkSigningOptions(options.signing);
  checkIntegrityOptions(policy, anchors);

  function keyStore(): Promise<KeyStore<unknown>> {
    keyStorePromise ??= keyStoreOf(options);

    return keyStorePromise;
  }

  function keyring(): Promise<Keyring> {
    keyringPromise ??= keyringOf(options.signing);
    // A bad key fails every call the same way; nothing is cached on failure.
    keyringPromise.catch(() => {
      keyringPromise = undefined;
    });

    return keyringPromise;
  }

  const db = database as DatabaseAdapter<unknown>;

  function checkEvent(event: EventHandle): void {
    if (!events.has(event)) {
      throw new AuditConfigError(`${event.action} is not in this instance's events`);
    }
  }

  const warned = new Set<string>();

  async function prepareFor(request: Omit<PrepareRequest, 'defaultTenant'>): Promise<Prepared> {
    checkEvent(request.event);

    const prepared = await prepare({ ...request, defaultTenant: options.tenant?.default });

    if (options.dev === true) {
      for (const field of unmarkedFields(prepared)) {
        const warning = `auditeur: ${request.event.action}: ${field} and has no privacy marker, so it is stored in clear. Mark it pii(), sensitive() or secret().`;

        if (!warned.has(warning)) {
          warned.add(warning);
          console.warn(warning);
        }
      }
    }

    return prepared;
  }

  async function write(tx: unknown, prepared: Prepared[], links: Links): Promise<AuditEntry[]> {
    if (capabilities.maxBatch !== null && prepared.length > capabilities.maxBatch) {
      throw new AuditAdapterError(
        `This adapter takes at most ${capabilities.maxBatch} entries at once, not ${prepared.length}`,
      );
    }

    const store = await keyStore();
    const built: Built[] = [];

    for (const [index, item] of prepared.entries()) {
      const causedBy = index === 0 ? null : links.causedBy(built[0]!);

      built.push(
        await build({
          prepared: item,
          keyStore: store,
          tx,
          resolvers: options,
          causedBy,
          batchId: links.batchId,
        }),
      );
    }

    let results: InsertResult[];

    try {
      results = await database.insert(
        tx as Tx | null,
        built.map((item) => item.row),
        { seal: sealing === 'inline' },
      );
    } catch (error) {
      // The adapter's own errors, such as a config error about its tables, pass through.
      if (error instanceof AuditError) throw error;

      throw new AuditAdapterError(`The database adapter failed to insert: ${String(error)}`, {
        cause: error,
      });
    }

    return Promise.all(
      results.map((result, index) =>
        result.inserted
          ? {
              ...built[index]!.entry,
              occurredAt: built[index]!.entry.occurredAt ?? result.entry.recordedAt,
              recordedAt: result.entry.recordedAt,
              seal: result.entry.seal,
            }
          : decodeEntry(result.entry, store, { tx }),
      ),
    );
  }

  function txOf(tx: unknown, written: readonly EventHandle[]): unknown {
    const needsTx =
      capabilities.transactions === 'interactive' &&
      written.some((event) => !event.options.standalone);

    if ((tx === null || tx === undefined) && needsTx) {
      throw new AuditValidationError(
        `${written[0]!.action}: log() needs tx, the transaction of the change it records. ` +
          'Use deny() for denials, or define the event with standalone: true.',
      );
    }

    return tx ?? null;
  }

  function writer(bound: AuditContext | null): AuditWriter<Tx> {
    function store(): ContextStore {
      const current = currentStore();

      return bound === null ? (current ?? newStore({})) : newStore(bound, current);
    }

    return {
      async log(event, input) {
        const prepared = await prepareFor({ event, input, mode: 'log', store: store() });
        const tx = (input as { tx?: unknown }).tx;
        const [entry] = await write(txOf(tx, [event]), [prepared], NO_LINKS);

        return entry!;
      },

      async deny(event, input) {
        const prepared = await prepareFor({ event, input, mode: 'deny', store: store() });
        // A denial commits on its own: the business transaction usually rolls back.
        const [entry] = await write(null, [prepared], NO_LINKS);

        return entry!;
      },

      async stage(event, input) {
        const prepared = await prepareFor({ event, input, mode: 'stage', store: store() });
        const staged: Staged = { event: event, input: input as Record<string, unknown>, prepared };

        STAGED.add(staged);

        return staged;
      },

      async logLinked(input) {
        const prepared = [input.cause, ...input.effects].map(stagedOf);
        const tx = txOf(
          input.tx,
          prepared.map((item) => item.event),
        );

        return write(tx, prepared, { batchId: null, causedBy: (cause) => cause.row.id });
      },

      async logBatch(input) {
        const prepared = input.entries.map(stagedOf);

        if (prepared.length === 0) return [];

        const tx = txOf(
          input.tx,
          prepared.map((item) => item.event),
        );

        return write(tx, prepared, { batchId: ulid(), causedBy: () => null });
      },
    };
  }

  function stagedOf(entry: StagedEntry): Prepared {
    if (!STAGED.has(entry)) throw new AuditValidationError('Pass entries returned by stage()');

    checkEvent(entry.event);

    return (entry as Staged).prepared;
  }

  async function seal(runOptions: SealRunOptions = {}): Promise<SealRun> {
    if (!retentionWarned) {
      retentionWarned = true;
      console.warn(`auditeur: ${NO_RETENTION}`);
    }

    const limit = runOptions.limit ?? DEFAULT_SEAL_LIMIT;
    const tenants =
      runOptions.tenantId === undefined
        ? await database.pendingTenants({ limit })
        : [runOptions.tenantId];
    const run: SealRun = {
      sealed: 0,
      tenants: 0,
      more: tenants.length === limit,
      checkpoints: 0,
      anchored: 0,
      anchorErrors: [],
      certificates: 0,
    };

    const failures: unknown[] = [];

    // One tenant that cannot be sealed must not hold up the others: it is the longest
    // waiting, so it would come first in every run.
    for (const tenantId of tenants) {
      let result: SealResult;

      try {
        result = await database.seal(tenantId, { limit });
      } catch (error) {
        failures.push(new AuditAdapterError(`Sealing ${tenantId} failed`, { cause: error }));
        continue;
      }

      run.sealed += result.sealed;

      if (result.sealed > 0) run.tenants += 1;

      if (result.sealed === limit) run.more = true;
    }

    const { signer } = await keyring();

    if (signer !== null) {
      const due =
        runOptions.tenantId === undefined
          ? await database.checkpointsDue({ ...policy, limit })
          : [runOptions.tenantId];

      for (const tenantId of due) {
        try {
          if ((await checkpointTenant(db, tenantId, { key: signer, policy })) !== null) {
            run.checkpoints += 1;
          }
        } catch (error) {
          failures.push(
            new AuditAdapterError(`Signing a checkpoint for ${tenantId} failed`, { cause: error }),
          );
        }
      }
    }

    if (signer !== null) {
      try {
        run.certificates = await certifyErasures(db, signer, limit);
      } catch (error) {
        failures.push(
          new AuditAdapterError('Signing erasure certificates failed', { cause: error }),
        );
      }
    }

    if (anchors.length > 0) {
      const anchored = await publishToAnchors(db, anchors, limit);

      run.anchored = anchored.published;
      run.anchorErrors = anchored.errors;
    }

    if (failures.length > 0) {
      throw new AuditAdapterError(
        `Sealing failed for ${failures.length} of ${tenants.length} tenants; the others were sealed (${run.sealed} entries)`,
        { cause: new AggregateError(failures) },
      );
    }

    return run;
  }

  const unbound = writer(null);
  const instance: Auditeur<Tx> = {
    ...unbound,
    database,
    context: {
      run: (context, fn) => runInContext(context, fn),
      get: () => currentStore()?.context,
    },
    bind: (context) => writer(context),
    seal,
    startSealer: (sealerOptions = {}) => startSealer(seal, sealerOptions),
    async health() {
      const [adapterHealth, ring, now] = await Promise.all([
        database.health(),
        keyring(),
        database.now(),
      ]);
      const anchorHealth = await Promise.all(
        anchors.map(async (anchor): Promise<AnchorHealth> => {
          const lag = await database.anchorLag(anchor.name);

          return {
            name: anchor.name,
            behind: lag.behind,
            oldestMs:
              lag.oldestCreatedAt === null
                ? null
                : Date.parse(now) - Date.parse(lag.oldestCreatedAt),
          };
        }),
      );
      const signed = ring.verifiers.size > 0;
      const warnings: string[] = [];

      if (!signed) {
        warnings.push(
          'The log is unsigned: anyone who can write to the database can rewrite a chain without being caught. Set signing.',
        );
      } else if (anchors.length === 0) {
        warnings.push(
          'No anchor is configured: whoever holds both the database and the signing key can rewrite history. Add an anchor.',
        );
      }

      if (options.retention === undefined) warnings.push(NO_RETENTION);

      return { sealing, ...adapterHealth, signed, anchors: anchorHealth, warnings };
    },
    async verify(verifyOptions) {
      const ring = await keyring();

      return verifyChain(db, verifyOptions, { keys: ring.verifiers, anchors, policy });
    },
    async *exportBundle(bundleOptions) {
      yield* exportBundle(db, (await keyring()).verifiers, bundleOptions);
    },
    async publicKeys() {
      return (await keyring()).jwks;
    },
    query: (queryOptions = {}) => query(queryOptions),
    hold: (holdOptions) => placeHold(lifecycleDeps, holdOptions),
    release: (releaseOptions) => releaseHold(lifecycleDeps, releaseOptions),
    holds: (holdsOptions) => listHolds(lifecycleDeps, holdsOptions),
    erase: (eraseOptions) => erase(lifecycleDeps, eraseOptions),
    redact: (redactOptions) => redact(lifecycleDeps, redactOptions),
    purge: (purgeOptions) => purge(lifecycleDeps, purgeOptions),
    cleanUpPurges: (cleanUpOptions) => cleanUpPurges(lifecycleDeps, cleanUpOptions),
    erasureCertificate: (certificateOptions) =>
      erasureCertificate(lifecycleDeps, certificateOptions),
    retentionReport: (reportOptions) => retentionReport(lifecycleDeps, reportOptions),
    exportForSubject: (exportOptions) => exportForSubject(lifecycleDeps, exportOptions),
    async *export(exportOptions) {
      const read = await prepareRead(
        readDeps,
        { ...exportOptions, reader: currentStore()?.context },
        'export',
      );
      const run = { count: 0 };
      let complete = false;

      try {
        yield* exportLines(readDeps, read, {
          ...exportOptions,
          run,
          exportedAt: await database.now(),
        });
        complete = true;
      } finally {
        // Every read of the log is logged, also one the reader stopped early or that failed:
        // the entries already sent were read.
        await recordRead(read, AuditLogExported, {
          metadata: {
            filter: await loggedFilter(readDeps, read),
            format: exportOptions.format,
            count: run.count,
            complete,
          },
        });
      }
    },
  };

  const readDeps: ReadDeps = {
    db,
    keyStore,
    events: byAction,
    authorize: options.authorize,
    defaultTenant: options.tenant?.default,
  };

  /** The entry that records a lifecycle change, built to be written in the change's transaction. */
  async function recorded(
    event: AuditEvent,
    input: Record<string, unknown>,
    tenantId: string,
  ): Promise<Recorded> {
    const current = currentStore();
    const store = newStore(
      { tenantId, actor: current?.context.actor ?? { type: 'system', name: 'auditeur' } },
      current,
    );
    const item = await build({
      prepared: await prepareFor({ event, input, mode: 'log', store }),
      keyStore: await keyStore(),
      tx: null,
      resolvers: options,
      causedBy: null,
      batchId: null,
    });

    return { entry: item.row, seal: sealing === 'inline' };
  }

  const lifecycleDeps: LifecycleDeps = {
    db,
    keyStore,
    keyring,
    retention: options.retention,
    read: readDeps,
    tiers: new Map(options.events.map((event) => [event.action, event.options.tier])),
    context: () => currentStore()?.context,
    record: recorded,
  };

  async function query(queryOptions: QueryOptions): Promise<QueryPage> {
    const read = await prepareRead(
      readDeps,
      { ...queryOptions, reader: currentStore()?.context },
      'query',
    );
    const page = await readPage(readDeps, read, queryOptions);
    const order = queryOptions.order ?? 'newest';
    const filterText = await loggedFilter(readDeps, read);
    // One entry per reader and filter per 10 minutes, so paging does not flood the log.
    const window = Math.floor(Date.now() / READ_LOG_WINDOW_MS);
    const dedupe = await sha256Hex(
      JSON.stringify([read.reader?.actor ?? null, filterText, order, window]),
    );

    await recordRead(read, AuditLogViewed, {
      metadata: { filter: filterText, order, count: page.entries.length },
      idempotencyKey: `audit_log.viewed:${dedupe.slice(0, 40)}`,
    });

    return page;
  }

  /** Writes an `audit_log.*` entry as the reader, in the tenant read. */
  async function recordRead(
    read: PreparedRead,
    event: AuditEvent,
    input: ReadRecord,
  ): Promise<void> {
    const reader = read.reader;

    await writer({
      tenantId: read.tenantId,
      actor: reader?.actor ?? { type: 'system', name: 'unknown reader' },
      ...(reader?.requestId === undefined ? {} : { requestId: reader.requestId }),
      ...(reader?.origin === undefined ? {} : { origin: reader.origin }),
    }).log(event, input as never);
  }

  const runner: EventRunner = {
    log: (event, input) => unbound.log(event as AuditEvent, input as never),
    deny: (event, input) => unbound.deny(event as AuditEvent, input as never),
    stage: (event, input) => unbound.stage(event as AuditEvent, input as never),
    query: (event, input) => {
      const given = (input ?? {}) as QueryOptions;

      return query({
        ...given,
        filter: { ...normalizeFilter(given.filter ?? {}), action: [event.action] },
      });
    },
  };

  for (const event of options.events) bindEvent(event, runner, replaceable);

  return instance;
}

interface Links {
  batchId: string | null;
  causedBy: (cause: Built) => string | null;
}

const NO_LINKS: Links = { batchId: null, causedBy: () => null };

function checkKeys<Tx>(options: AuditeurOptions<Tx>): void {
  const keys = options.keys as unknown;

  if (typeof keys !== 'object' || keys === null) {
    throw new AuditConfigError('keys must be { kek } or a KeyStore');
  }

  if ('kek' in keys) {
    if (typeof keys.kek !== 'string') throw new AuditConfigError('keys.kek must be a string');

    if (options.database.keyStore === undefined) {
      throw new AuditConfigError('This database adapter has no key store: pass keys as a KeyStore');
    }
  }
}

function checkSealing(sealing: SealingMode, capabilities: AdapterCapabilities): void {
  if (sealing !== 'deferred' && sealing !== 'inline') {
    throw new AuditConfigError('sealing must be deferred or inline');
  }

  if (sealing === 'inline' && capabilities.sealing === 'deferred') {
    throw new AuditConfigError('This database adapter cannot seal inline');
  }
}

function checkIntegrityOptions(policy: CheckpointPolicy, anchors: readonly Anchor[]): void {
  if (!Number.isSafeInteger(policy.every) || policy.every < 1) {
    throw new AuditConfigError('checkpoints.every must be a whole number of 1 or more');
  }

  if (!Number.isFinite(policy.maxAgeMs) || policy.maxAgeMs < 0) {
    throw new AuditConfigError('checkpoints.maxAgeMs must be 0 or more');
  }

  const names = new Set<string>();

  for (const anchor of anchors) {
    if (
      typeof anchor?.name !== 'string' ||
      anchor.name === '' ||
      typeof anchor.publish !== 'function'
    ) {
      throw new AuditConfigError('Each anchor must have a name and a publish() function');
    }

    if (names.has(anchor.name)) {
      throw new AuditConfigError(`Two anchors are named ${anchor.name}: give one a name option`);
    }

    names.add(anchor.name);
  }
}

function startSealer(
  seal: (options: SealRunOptions) => Promise<SealRun>,
  options: SealerOptions,
): Sealer {
  const intervalMs = options.intervalMs ?? DEFAULT_SEAL_INTERVAL_MS;
  const onError = options.onError ?? ((error: unknown) => console.error('auditeur sealer:', error));
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running: Promise<void> | undefined;

  function schedule(delay: number): void {
    if (stopped) return;

    timer = setTimeout(() => {
      running = tick();
    }, delay);
    // A sealer alone should not keep a Node process running.
    (timer as { unref?: () => void }).unref?.();
  }

  async function tick(): Promise<void> {
    let delay = intervalMs;

    try {
      const run = await seal(options.limit === undefined ? {} : { limit: options.limit });

      for (const error of run.anchorErrors) onError(error);

      if (run.more) delay = 0;
    } catch (error) {
      onError(error);
    }

    schedule(delay);
  }

  schedule(0);

  return {
    async stop() {
      stopped = true;
      clearTimeout(timer);
      await running;
    },
  };
}

function registerEvents(list: readonly EventHandle[]): Set<EventHandle> {
  const events = new Set<EventHandle>();
  const actions = new Map<string, EventHandle>();

  for (const item of list) {
    const other = actions.get(item.action);

    if (other !== undefined && other !== item) {
      throw new AuditConfigError(`Two different events are named ${item.action}`);
    }

    actions.set(item.action, item);
    events.add(item);
  }

  return events;
}

async function keyStoreOf<Tx>(options: AuditeurOptions<Tx>): Promise<KeyStore<unknown>> {
  const keys = options.keys;

  if (!('kek' in keys)) return keys as KeyStore<unknown>;

  return options.database.keyStore!(await importKek(keys.kek, keys.kekId)) as KeyStore<unknown>;
}
