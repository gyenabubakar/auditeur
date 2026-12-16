import {
  collectEvidence,
  COMPLIANCE_EVENTS,
  coverage,
  evidenceFiles,
  evidenceRun,
  recordEvidence,
} from './compliance/index.ts';
import { currentStore, runInContext } from './context.ts';
import {
  checkAlerts,
  checkRunLimit,
  closeCoalesceWindows,
  createStream,
  deleteStream,
  deliver,
  DELIVERY_EVENTS,
  forward,
  listStreams,
  pauseStream,
  replayStream,
  resumeStream,
  startLoop,
  testStream,
  updateStream,
} from './delivery/index.ts';
import { baseOf, bindEvent } from './events/index.ts';
import { health, NO_RETENTION } from './health.ts';
import {
  checkSigningOptions,
  DEFAULT_CHECKPOINTS,
  exportBundle,
  keyringOf,
  verifyChain,
} from './integrity/index.ts';
import { DEFAULT_SEAL_LIMIT, seal, startSealer } from './integrity/seal.ts';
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
  rewrapKeys,
} from './lifecycle/index.ts';
import { createWriter } from './pipeline/writer.ts';
import { INTERNAL_EVENTS, normalizeFilter } from './query/index.ts';
import { loggedBundle, query, readerFor } from './query/reader.ts';
import {
  checkIntegrityOptions,
  checkKeys,
  checkSealing,
  checkStorage,
  keyStoreOf,
  ownEvents,
  registerEvents,
  reportPacks,
  watchMutations,
} from './startup.ts';
import type { DatabaseAdapter, KeyStore } from './adapter.ts';
import type { Auditeur, AuditeurOptions, SealRun, Streams } from './auditeur-types.ts';
import type { PackCheck } from './compliance/index.ts';
import type { StreamDeps } from './delivery/index.ts';
import type { AuditEvent, EventRunner } from './events/index.ts';
import type { CheckpointPolicy, Keyring } from './integrity/index.ts';
import type { SealPass } from './integrity/seal.ts';
import type { LifecycleDeps } from './lifecycle/index.ts';
import type { QueryOptions, ReadDeps } from './query/index.ts';
import type { ReaderDeps } from './query/reader.ts';

/** How many of a tenant's newest entries `coverage({ tenantId })` reads. */
const COVERAGE_SAMPLE = 200;

/** Actions Auditeur writes itself, never from an app's call site. */
const BUILT_IN_ACTIONS: ReadonlySet<string> = new Set(
  [...INTERNAL_EVENTS, ...LIFECYCLE_EVENTS, ...DELIVERY_EVENTS, ...COMPLIANCE_EVENTS].map(
    (event) => event.action,
  ),
);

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
  const own = ownEvents(options.events);

  checkRetention(options.retention, own);

  // Said once, by the sealer, which every setup runs: not by every short-lived instance.
  let retentionWarned = options.retention !== undefined || replaceable;

  const events = registerEvents([
    ...own,
    ...INTERNAL_EVENTS,
    ...LIFECYCLE_EVENTS,
    ...DELIVERY_EVENTS,
    ...COMPLIANCE_EVENTS,
  ]);
  const alerts = options.alerts ?? [];

  checkAlerts(alerts);
  const byAction = new Map([...events].map((event) => [event.action, event]));
  const packCheck: PackCheck = {
    packs: options.packs ?? [],
    events: byAction,
    alertIds: new Set(alerts.map((alert) => alert.id)),
    retention: options.retention,
  };

  reportPacks(packCheck);
  const sealing = options.sealing ?? 'deferred';

  let keyStorePromise: Promise<KeyStore<unknown>> | undefined;

  let keyringPromise: Promise<Keyring> | undefined;
  const anchors = options.anchors ?? [];
  const policy: CheckpointPolicy = { ...DEFAULT_CHECKPOINTS, ...options.checkpoints };
  const policyKnown = options.checkpoints !== undefined || options.signing?.current !== undefined;

  checkKeys(options);
  checkSealing(sealing, database.capabilities);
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

  // With split storage, `database` keeps the outbox, the keys and the coalescing counters, and
  // the log is in `storage.log`.
  const app = database as DatabaseAdapter<unknown>;
  const split = options.storage !== undefined;

  checkStorage(options, sealing);
  watchMutations(options);

  const db = options.storage?.log ?? app;
  const writes = createWriter({ options, events, sealing, keyStore });
  const unbound = writes.bind(null);
  const readDeps: ReadDeps = {
    db,
    keyStore,
    events: byAction,
    authorize: options.authorize,
    defaultTenant: options.tenant?.default,
  };

  const readerDeps: ReaderDeps = {
    read: readDeps,
    log: (context, event, input) => writes.bind(context).log(event, input as never),
  };

  const streamDeps: StreamDeps = {
    db,
    keyStore,
    defaultTenant: options.tenant?.default,
    context: () => currentStore()?.context,
    record: writes.record,
    destinations: options.destinations ?? {},
    streams: options.streams ?? {},
    async log(event, input, tenantId) {
      const actor = currentStore()?.context.actor ?? { type: 'system', name: 'auditeur' };

      await writes.bind({ tenantId, actor }).log(event, input as never);
    },
  };

  const lifecycleDeps: LifecycleDeps = {
    db,
    keyStore,
    app: split ? app : null,
    async drainOutbox() {
      if (!split) return;

      let more = true;

      while (more) more = (await forward(forwardDeps(), {})).more;
    },
    keyring,
    retention: options.retention,
    read: readDeps,
    tiers: new Map(own.map((event) => [event.action, event.options.tier])),
    context: () => currentStore()?.context,
    record: writes.record,
  };

  function deliveryDeps() {
    return {
      db,
      keyStore,
      read: readDeps,
      alerts,
      destinations: options.destinations ?? {},
      streams: options.streams ?? {},
      record: writes.record,
      closeCoalesceWindows: () =>
        closeCoalesceWindows({ db: app, outbox: split, record: writes.record }, DEFAULT_SEAL_LIMIT),
    };
  }

  function forwardDeps() {
    return { intake: app, log: db };
  }

  async function sealOnce(runOptions: SealPass = {}): Promise<SealRun> {
    if (!retentionWarned) {
      retentionWarned = true;
      console.warn(`auditeur: ${NO_RETENTION}`);
    }

    return seal({ db, keyring, policy, anchors }, runOptions);
  }

  const streams: Streams = {
    create: (createOptions) => createStream(streamDeps, createOptions),
    update: (updateOptions) => updateStream(streamDeps, updateOptions),
    pause: (ref) => pauseStream(streamDeps, ref),
    resume: (ref) => resumeStream(streamDeps, ref),
    replay: (replayOptions) => replayStream(streamDeps, replayOptions),
    delete: (ref) => deleteStream(streamDeps, ref),
    list: (listOptions) => listStreams(streamDeps, listOptions),
    test: (ref) => testStream(streamDeps, ref),
  };

  const instance: Auditeur<Tx> = {
    ...unbound,
    ...readerFor(readerDeps, null),
    database,
    context: {
      run: (context, fn) => runInContext(context, fn),
      get: () => currentStore()?.context,
    },
    bind: (context) => ({ ...writes.bind(context), ...readerFor(readerDeps, context) }),
    seal: (runOptions) => sealOnce({ ...runOptions, anchor: true }),
    startSealer: (sealerOptions = {}) => startSealer({ db, anchors, sealOnce }, sealerOptions),
    health: () =>
      health({
        db,
        app,
        intake: split ? app : null,
        keyring,
        anchors,
        sealing,
        retention: options.retention !== undefined,
      }),
    async verify(verifyOptions) {
      const ring = await keyring();

      return verifyChain(db, verifyOptions, {
        keys: ring.verifiers,
        anchors,
        policy: policyKnown ? policy : null,
      });
    },
    async *exportBundle(bundleOptions) {
      const { verifiers } = await keyring();

      yield* loggedBundle(readerDeps, bundleOptions.tenantId, (tenantId) =>
        exportBundle(db, verifiers, { ...bundleOptions, tenantId }),
      );
    },
    async evidence(evidenceOptions) {
      const run = await evidenceRun(readerDeps, options.packs ?? [], evidenceOptions);
      const evidence = await collectEvidence(run);

      await recordEvidence(readerDeps, run, { evidence, exported: false, complete: true });

      return evidence;
    },
    async *evidenceExport(evidenceOptions) {
      const run = await evidenceRun(readerDeps, options.packs ?? [], {
        ...evidenceOptions,
        sample: 0,
      });
      const evidence = await collectEvidence(run);
      let complete = false;

      try {
        yield* evidenceFiles({
          deps: readDeps,
          read: run.read,
          control: run.control,
          evidence,
          keys: (await keyring()).verifiers,
        });
        complete = true;
      } finally {
        await recordEvidence(readerDeps, run, { evidence, exported: true, complete });
      }
    },
    coverage: (coverageOptions = {}) =>
      coverage(
        {
          packs: packCheck,
          builtIn: BUILT_IN_ACTIONS,
          db,
          health: () => instance.health(),
          sample: async (tenantId) =>
            (await query(readerDeps, { tenantId, limit: COVERAGE_SAMPLE }, currentStore()?.context))
              .entries,
        },
        coverageOptions,
      ),
    async publicKeys() {
      return (await keyring()).jwks;
    },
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
    rewrapKeys: (rewrapOptions) =>
      rewrapKeys(
        {
          keyStore,
          actor: () => currentStore()?.context.actor,
          log: (context, event, input) => writes.bind(context).log(event, input as never),
        },
        rewrapOptions,
      ),
    streams,
    deliver: (deliverOptions) => deliver(deliveryDeps(), deliverOptions),
    startDelivery: (loopOptions = {}) => {
      checkRunLimit(loopOptions.limit);

      return startLoop(async () => {
        const run = await deliver(deliveryDeps(), loopOptions);

        return { more: run.more, errors: run.errors };
      }, loopOptions);
    },
    forward: (forwardOptions = {}) => forward(forwardDeps(), forwardOptions),
    startForwarder: (loopOptions = {}) => {
      checkRunLimit(loopOptions.limit);

      return startLoop(async () => {
        const run = await forward(forwardDeps(), loopOptions);

        return { more: run.more, errors: [] };
      }, loopOptions);
    },
  };

  const runner: EventRunner = {
    log: (event, input) => unbound.log(event as AuditEvent, input as never),
    deny: (event, input) => unbound.deny(event as AuditEvent, input as never),
    stage: (event, input) => unbound.stage(event as AuditEvent, input as never),
    query: (event, input) => {
      const given = (input ?? {}) as QueryOptions;

      return query(
        readerDeps,
        { ...given, filter: { ...normalizeFilter(given.filter ?? {}), action: [event.action] } },
        currentStore()?.context,
      );
    },
  };

  // An extended event's original is bound too: code that logs it, such as an integration,
  // writes through the extension.
  for (const event of own) {
    bindEvent(event, runner, replaceable);

    if (baseOf(event) !== event) bindEvent(baseOf(event), runner, replaceable);
  }

  return instance;
}
