import { adminTenant } from '~/context.ts';
import { isEncryptedValue } from '~/crypto.ts';
import { AuditAdapterError, AuditConfigError, AuditValidationError } from '~/errors.ts';
import { certificateSignatureValid, signPurge } from '~/integrity/records.ts';
import {
  formatFilter,
  normalizeFilter,
  prepareRead,
  resolveEmails,
  viewOf,
} from '~/query/index.ts';
import { ulid } from '~/ulid.ts';
import type {
  DatabaseAdapter,
  ErasureCertificate,
  ErasureReceipt,
  ForgetKeys,
  Hold,
  KeyStore,
  Recorded,
  RedactResult,
  StoredEntry,
  TierCount,
} from '~/adapter.ts';
import type { Json } from '~/canonicalize.ts';
import type { AuditContext, AuditEvent } from '~/events/index.ts';
import type { Keyring } from '~/integrity/keyring.ts';
import type { FilterAst, FilterInput, ReadDeps } from '~/query/index.ts';
import type { AuditEntryView } from '~/query/view.ts';
import {
  AuditLogHoldPlaced,
  AuditLogHoldReleased,
  AuditLogPurged,
  AuditLogSubjectExported,
  DataErased,
  DataRedacted,
} from './events.ts';
import { cutoff } from './retention.ts';
import type { RetentionOptions } from './retention.ts';

/** The most times an erasure runs again because an entry reached the outbox while it ran. */
const ERASE_ATTEMPTS = 5;

/** Thrown inside an erasure that found an entry in the outbox: it is undone and run again. */
class OutboxChanged extends Error {}

export interface HoldOptions {
  /** Defaults to the context's tenant. */
  tenantId?: string;
  /** Hold only what mentions this person. */
  subjectId?: string;
  /** Hold only what matches, such as `action:billing.* created:<2027`. */
  filter?: FilterInput | FilterAst | string;
  /** Why, such as the case number. The list of holds keeps it in clear: name no person. */
  reason: string;
}

export interface ReleaseOptions {
  tenantId?: string;
  holdId: string;
}

export interface HoldsOptions {
  tenantId?: string;
  /** Defaults to `true`: only holds not released yet. */
  active?: boolean;
}

export interface EraseOptions {
  tenantId?: string;
  subjectId: string;
  /** Your reference for the request, such as a ticket id. It goes into the certificate. */
  requestRef?: string;
}

export interface RedactOptions {
  tenantId?: string;
  entryId: string;
  /** Stored encrypted. */
  reason: string;
}

export interface RedactReceipt {
  tenantId: string;
  entryId: string;
  /** The `data.redacted` entry. */
  eventId: string;
  kidsDestroyed: string[];
}

export interface PurgeOptions {
  tenantId?: string;
  /** Count what would go, and delete nothing. */
  dryRun?: boolean;
  /** The most entries to delete per tier in this run. Defaults to 1 000 000. */
  limit?: number;
  /**
   * Also clean up what the deleted entries leave behind (subject references, keys), in small
   * batches, after the delete. Defaults to `true`. With `false`, run `cleanUpPurges()` later,
   * such as at a quiet hour: until then the keys of people no entry mentions any more stay.
   */
  cleanUp?: boolean;
}

export interface CleanUpOptions {
  tenantId?: string;
}

export interface TierPurge {
  tier: string;
  /** Entries that happened before this time are past retention. */
  before: string;
  /** Past retention and under no hold. With `dryRun`, what would be deleted. */
  count: number;
  deleted: number;
  /** The signed record, or `null` when nothing was deleted. */
  purgeId: string | null;
}

/** Entries stored under a tier that `retention.tiers` does not list. */
export interface UnknownTier {
  tier: string;
  count: number;
  oldest: string | null;
}

export interface PurgeReport {
  tenantId: string;
  dryRun: boolean;
  tiers: TierPurge[];
  /**
   * Not purged: no retention is known for these tiers, so their entries stay until a tier of
   * that name is added to `retention.tiers`.
   */
  unknownTiers: UnknownTier[];
  /** Purges whose cleanup was finished in this run, earlier unfinished ones included. */
  cleanedUp: number;
}

export interface CertificateOptions {
  tenantId?: string;
  /** The `data.erased` entry, from the receipt `erase()` returned. */
  eventId: string;
}

export interface RetentionReport {
  tenantId: string;
  tiers: Array<{
    tier: string;
    keep: string;
    /** The actions of this instance's events in the tier. */
    actions: string[];
    count: number;
    oldest: string | null;
  }>;
  /** Entries in tiers that `retention.tiers` does not list: no purge deletes them. */
  unknownTiers: UnknownTier[];
}

export interface SubjectExportOptions {
  tenantId?: string;
  subjectId: string;
  /** For `description`. Defaults to `en`. */
  locale?: string;
}

/** What the lifecycle methods need from the instance. */
export interface LifecycleDeps {
  db: DatabaseAdapter<unknown>;
  keyStore(): Promise<KeyStore<unknown>>;
  /** With split storage, the app's database, where the keys are: `db` then has none. */
  app: DatabaseAdapter<unknown> | null;
  /** With split storage, copies the whole outbox to the log database. Else does nothing. */
  drainOutbox(): Promise<void>;
  keyring(): Promise<Keyring>;
  retention: RetentionOptions | undefined;
  read: ReadDeps;
  /** The instance's events and their tiers, for the retention report. */
  tiers: ReadonlyMap<string, string | undefined>;
  context(): AuditContext | undefined;
  /** Builds the entry that records a change, for the adapter to write with it. */
  record(event: AuditEvent, input: Record<string, unknown>, tenantId: string): Promise<Recorded>;
}

const DEFAULT_PURGE_LIMIT = 1_000_000;
/** Entries cleaned up per transaction after a purge. */
const CLEANUP_BATCH = 10_000;
const SUBJECT_PAGE = 500;

function tenantOf(deps: LifecycleDeps, tenantId: string | undefined): string {
  return adminTenant(deps.context(), tenantId, deps.read.defaultTenant);
}

/** Who did it, as one line of text for a hold's `placedBy` and `releasedBy`. */
function actorLabel(context: AuditContext | undefined): string {
  const actor = context?.actor;

  if (actor === undefined) return 'system:unknown';

  switch (actor.type) {
    case 'user':
      return `user:${'id' in actor ? actor.id : actor.user.id}`;

    case 'api_key':
      return `api_key:${actor.key.id}`;

    case 'system':
    case 'agent':
      return `${actor.type}:${actor.name}`;

    case 'impersonation':
      return `impersonation:${actor.operator.id}`;

    default:
      return 'anonymous';
  }
}

function text(value: unknown, name: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new AuditValidationError(`${name} must be a non-empty string`);
  }

  return value;
}

/** Someone, by id only: never an email or a name, which erasure would then have to reach. */
function personRef(subjectId: string): Record<string, unknown> {
  return { id: subjectId, email: null, name: null };
}

interface TenantFilter {
  tenantId: string;
  filter: FilterAst;
}

/**
 * The filter with emails turned into ids. An email that matches no one is refused: the hold
 * would cover nothing, and purge would delete what it was placed to keep.
 */
async function holdFilter(deps: LifecycleDeps, read: TenantFilter): Promise<FilterAst> {
  const keyStore = await deps.keyStore();

  for (const key of ['actor', 'affectedUser'] as const) {
    for (const email of read.filter[key]?.filter((value) => value.includes('@')) ?? []) {
      const found = await resolveEmails(deps.db, keyStore, {
        tenantId: read.tenantId,
        filter: { [key]: [email] },
      });

      if (found[key]?.length === 0) {
        throw new AuditValidationError(
          `No one in ${read.tenantId} has the email ${email}: hold them by subjectId instead`,
        );
      }
    }
  }

  return resolveEmails(deps.db, keyStore, read);
}

export async function placeHold(deps: LifecycleDeps, options: HoldOptions): Promise<Hold> {
  const tenantId = tenantOf(deps, options.tenantId);
  const reason = text(options.reason, 'reason');
  const subjectId = options.subjectId === undefined ? null : text(options.subjectId, 'subjectId');
  let filter: FilterAst | null = null;

  if (options.filter !== undefined) {
    filter = await holdFilter(deps, { tenantId, filter: normalizeFilter(options.filter) });
  }

  const holdId = `hold_${ulid()}`;

  const recorded = await deps.record(
    AuditLogHoldPlaced,
    {
      metadata: {
        holdId,
        subjectId,
        filter: filter === null ? null : formatFilter(filter),
        reason,
      },
    },
    tenantId,
  );

  return deps.db.placeHold({
    ...recorded,
    hold: { tenantId, holdId, subjectId, filter, reason, placedBy: actorLabel(deps.context()) },
  });
}

export async function releaseHold(deps: LifecycleDeps, options: ReleaseOptions): Promise<Hold> {
  const tenantId = tenantOf(deps, options.tenantId);
  const holdId = text(options.holdId, 'holdId');
  const recorded = await deps.record(AuditLogHoldReleased, { metadata: { holdId } }, tenantId);
  const released = await deps.db.releaseHold({
    ...recorded,
    tenantId,
    holdId,
    releasedBy: actorLabel(deps.context()),
  });

  if (released === null) {
    throw new AuditValidationError(`No active hold ${holdId} in ${tenantId}`);
  }

  return released;
}

export function listHolds(deps: LifecycleDeps, options: HoldsOptions = {}): Promise<Hold[]> {
  return deps.db.holds(tenantOf(deps, options.tenantId), { active: options.active ?? true });
}

/**
 * Destroys a person's key, so their personal data in every entry becomes unreadable at once,
 * and removes them from the email directory. No stored byte changes, so `verify()` still passes.
 */
export async function erase(deps: LifecycleDeps, options: EraseOptions): Promise<ErasureReceipt> {
  const tenantId = tenantOf(deps, options.tenantId);
  const subjectId = text(options.subjectId, 'subjectId');
  const requestRef =
    options.requestRef === undefined ? null : text(options.requestRef, 'requestRef');
  const recorded = await deps.record(
    DataErased,
    { affectedUser: personRef(subjectId), metadata: { requestRef } },
    tenantId,
  );
  const store = await deps.keyStore();

  async function destroyKeys(): Promise<string[]> {
    return store.destroy(tenantId, await store.subjectKids(tenantId, subjectId));
  }

  const request = { ...recorded, tenantId, subjectId, requestRef };
  const { app } = deps;

  // The log database destroys the keys in the app database, before it commits. An entry
  // that reached the outbox since the copy has to be counted and hold-checked first: the
  // erasure is undone and runs again.
  async function destroyInApp(): Promise<string[]> {
    const kids = await app!.destroySubjectKeys!(tenantId, subjectId);

    if (kids === null) throw new OutboxChanged();

    await store.destroy(tenantId, kids);

    return kids;
  }

  if (app !== null) {
    for (let attempt = 1; ; attempt++) {
      // Entries in the outbox mention the person too: they must be in the log database for
      // the holds check, the count in the receipt, and the directory to know the person is
      // erased.
      await deps.drainOutbox();

      try {
        return (await deps.db.erase({ ...request, destroyKeys: destroyInApp })).receipt;
      } catch (error) {
        if (!(error instanceof OutboxChanged)) throw error;

        if (attempt === ERASE_ATTEMPTS) {
          throw new AuditAdapterError(
            `Entries about ${subjectId} keep reaching the outbox: try the erasure again`,
            { cause: error },
          );
        }
      }
    }
  }

  const result = await deps.db.erase(request);

  // The database's own key store: drops the keys this process cached. A key store of the app's
  // own: this is what destroys them.
  await destroyKeys();

  return result.receipt;
}

/** Makes one entry's `sensitive()` values unreadable, by destroying the entry's own key. */
export async function redact(deps: LifecycleDeps, options: RedactOptions): Promise<RedactReceipt> {
  const tenantId = tenantOf(deps, options.tenantId);
  const entryId = text(options.entryId, 'entryId');
  const stored = await deps.db.getById(tenantId, entryId);

  if (stored === null) throw new AuditValidationError(`No entry ${entryId} in ${tenantId}`);

  const recorded = await deps.record(
    DataRedacted,
    { target: { id: entryId }, metadata: { reason: text(options.reason, 'reason') } },
    tenantId,
  );
  const store = await deps.keyStore();
  const kids = entryKids(stored);

  function destroyKeys(): Promise<string[]> {
    return store.destroy(tenantId, kids);
  }

  let result: RedactResult;

  if (deps.app === null) {
    result = await deps.db.redact({ ...recorded, tenantId, entryId });
    await destroyKeys();
  } else {
    result = await deps.db.redact({ ...recorded, tenantId, entryId, destroyKeys });
  }

  return { tenantId, entryId, eventId: result.entry.id, kidsDestroyed: result.kidsDestroyed };
}

/** The entry keys its body uses. */
function entryKids(stored: StoredEntry): string[] {
  const kids = new Set<string>();

  function walk(value: Json): void {
    if (isEncryptedValue(value)) {
      if (value.$enc.kid.startsWith('ek_')) kids.add(value.$enc.kid);
    } else if (Array.isArray(value)) {
      value.forEach(walk);
    } else if (typeof value === 'object' && value !== null) {
      Object.values(value).forEach(walk);
    }
  }

  walk(JSON.parse(new TextDecoder().decode(stored.body)) as Json);

  return [...kids];
}

/**
 * Deletes the tenant's sealed entries that are past their tier's retention and under no hold.
 * Each tier's deletion is listed in a signed record, so `verify()` can tell it from tampering.
 */
export async function purge(deps: LifecycleDeps, options: PurgeOptions = {}): Promise<PurgeReport> {
  const tenantId = tenantOf(deps, options.tenantId);
  const dryRun = options.dryRun === true;
  const limit = options.limit ?? DEFAULT_PURGE_LIMIT;
  const { retention } = deps;

  if (retention === undefined) {
    throw new AuditConfigError(
      'purge() needs the retention option: how long each tier keeps entries',
    );
  }

  if (!Number.isSafeInteger(limit) || limit < 1) {
    throw new AuditValidationError('limit must be a whole number of 1 or more');
  }

  const { signer } = await deps.keyring();

  if (signer === null && !dryRun) {
    throw new AuditConfigError(
      'purge() needs signing.current: each purge is signed, so verify() can tell it from tampering',
    );
  }

  const now = await deps.db.now();
  const tiers: TierPurge[] = [];
  const unknownTiers = unknownTiersOf(await deps.db.tierCounts(tenantId), retention);

  for (const [tier, keep] of Object.entries(retention.tiers)) {
    const before = cutoff(now, keep);
    const plan = await deps.db.planPurge({
      tenantId,
      tier,
      isDefault: tier === retention.default,
      before,
      limit,
    });
    const report: TierPurge = { tier, before, count: plan.count, deleted: 0, purgeId: null };

    tiers.push(report);

    if (dryRun || plan.count === 0) continue;

    const record = await signPurge(signer!, {
      tenantId,
      purgeId: `purge_${ulid()}`,
      tier,
      before,
      ranges: plan.ranges,
      count: plan.count,
      createdAt: now,
    });
    const recorded = await deps.record(
      AuditLogPurged,
      { metadata: { purgeId: record.purgeId, tier, before, count: plan.count } },
      tenantId,
    );
    const result = await deps.db.purge({
      ...recorded,
      record,
      holdIds: plan.holdIds,
      ...forgetKeysOf(deps, tenantId),
    });

    report.deleted = result.deleted;
    report.purgeId = result.entry === null ? null : record.purgeId;
  }

  let cleanedUp = 0;

  if (!dryRun && options.cleanUp !== false) {
    cleanedUp = await cleanUpPurges(deps, { tenantId });
  }

  return { tenantId, dryRun, tiers, unknownTiers, cleanedUp };
}

function unknownTiersOf(counts: TierCount[], retention: RetentionOptions): UnknownTier[] {
  const unknown: UnknownTier[] = [];

  for (const { tier, count, oldest } of counts) {
    if (tier !== null && !Object.hasOwn(retention.tiers, tier)) {
      unknown.push({ tier, count, oldest });
    }
  }

  return unknown;
}

/** Cleans up after every purge of the tenant whose cleanup is not done. Returns how many. */
export function cleanUpPurges(deps: LifecycleDeps, options: CleanUpOptions = {}): Promise<number> {
  const tenantId = tenantOf(deps, options.tenantId);

  return deps.db.cleanUpPurges({ tenantId, batch: CLEANUP_BATCH, ...forgetKeysOf(deps, tenantId) });
}

/** With split storage, the keys of purged entries are deleted in the app's database. */
function forgetKeysOf(deps: LifecycleDeps, tenantId: string): { forgetKeys?: ForgetKeys } {
  const { app } = deps;

  if (app === null) return {};

  return { forgetKeys: (gone) => app.forgetKeys!(tenantId, gone) };
}

/**
 * The signed certificate of an erasure, made by the sealer once the `data.erased` entry is
 * sealed. `null` until then.
 */
export async function erasureCertificate(
  deps: LifecycleDeps,
  options: CertificateOptions,
): Promise<ErasureCertificate | null> {
  const tenantId = tenantOf(deps, options.tenantId);
  const certificate = await deps.db.certificate(tenantId, text(options.eventId, 'eventId'));

  if (certificate === null) return null;

  const key = (await deps.keyring()).verifiers.get(certificate.keyId);

  // A certificate is only worth handing out if it checks; one that does not was tampered with.
  if (key !== undefined && !(await certificateSignatureValid(key, certificate))) {
    throw new AuditConfigError(`The certificate of ${options.eventId} does not verify`);
  }

  return certificate;
}

interface RetentionReportOptions {
  tenantId?: string;
}

/** Each tier: how long it keeps entries, which events are in it, and its oldest entry. */
export async function retentionReport(
  deps: LifecycleDeps,
  options: RetentionReportOptions = {},
): Promise<RetentionReport> {
  const tenantId = tenantOf(deps, options.tenantId);
  const { retention } = deps;

  if (retention === undefined) {
    throw new AuditConfigError('The retention report needs the retention option');
  }

  const counts = await deps.db.tierCounts(tenantId);

  return {
    tenantId,
    tiers: Object.entries(retention.tiers).map((pair) => {
      const [tier, keep] = pair;
      const isDefault = tier === retention.default;
      const mine = counts.filter(
        (count) => count.tier === tier || (isDefault && count.tier === null),
      );
      const oldest = mine
        .map((count) => count.oldest)
        .filter((time) => time !== null)
        .sort()[0];

      return {
        tier,
        keep,
        actions: [...deps.tiers]
          .filter((item) => (item[1] ?? retention.default) === tier)
          .map((item) => item[0])
          .sort(),
        count: mine.reduce((sum, count) => sum + count.count, 0),
        oldest: oldest ?? null,
      };
    }),
    unknownTiers: unknownTiersOf(counts, retention),
  };
}

/**
 * Everything the log holds about one person, for their access request: one JSON document,
 * entries grouped by action, with only their own personal data decrypted.
 */
export async function* exportForSubject(
  deps: LifecycleDeps,
  options: SubjectExportOptions,
): AsyncGenerator<string> {
  const subjectId = text(options.subjectId, 'subjectId');
  const read = await prepareRead(
    deps.read,
    {
      ...(options.tenantId === undefined ? {} : { tenantId: options.tenantId }),
      reader: deps.context(),
    },
    'subject_export',
  );
  const keyStore = await deps.keyStore();
  const own = new Set(await keyStore.subjectKids(read.tenantId, subjectId));
  // Narrower than `authorize` allows, never wider: masked stays masked.
  const subjectRead = {
    ...read,
    permission: {
      pii: read.permission.pii === 'decrypt' ? { only: own } : read.permission.pii,
      sensitive: 'mask' as const,
    },
  };

  const grouped = new Map<string, AuditEntryView[]>();
  let count = 0;
  let complete = false;

  try {
    let after: string | null = null;

    for (;;) {
      const page: StoredEntry[] = await deps.db.subjectEntries(read.tenantId, subjectId, {
        after,
        limit: SUBJECT_PAGE,
      });

      for (const stored of page) {
        const view = await viewOf(deps.read, stored, {
          keyStore,
          read: subjectRead,
          locale: options.locale,
        });
        const list = grouped.get(view.action) ?? [];

        list.push(view);
        grouped.set(view.action, list);
        count += 1;
      }

      if (page.length < SUBJECT_PAGE) break;

      after = page.at(-1)!.id;
    }

    yield `{"tenantId":${JSON.stringify(read.tenantId)},"subjectId":${JSON.stringify(subjectId)},"exportedAt":${JSON.stringify(await deps.db.now())},"count":${count},"actions":{`;

    let first = true;

    for (const action of [...grouped.keys()].sort()) {
      yield `${first ? '' : ','}${JSON.stringify(action)}:${JSON.stringify(grouped.get(action))}`;
      first = false;
    }

    yield '}}\n';
    complete = true;
  } finally {
    const recorded = await deps.record(
      AuditLogSubjectExported,
      { affectedUser: personRef(subjectId), metadata: { count, complete } },
      read.tenantId,
    );

    await deps.db.insert(null, [recorded.entry], { seal: recorded.seal });
  }
}
