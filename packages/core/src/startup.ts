import { checkPacks } from './compliance/index.ts';
import { DEFAULT_KEK_ID, importKek } from './crypto.ts';
import { AuditConfigError } from './errors.ts';
import { baseOf } from './events/index.ts';
import type { AdapterCapabilities, DatabaseAdapter, KeyStore } from './adapter.ts';
import type { AuditeurOptions, SealingMode } from './auditeur-types.ts';
import type { PackCheck, PackProblem } from './compliance/index.ts';
import type { EventHandle } from './events/index.ts';
import type { Anchor, CheckpointPolicy } from './integrity/index.ts';

export function checkKeys<Tx>(options: AuditeurOptions<Tx>): void {
  const keys = options.keys as unknown;

  if (typeof keys !== 'object' || keys === null) {
    throw new AuditConfigError('keys must be { kek } or a KeyStore');
  }

  if ('kek' in keys) {
    if (typeof keys.kek !== 'string') throw new AuditConfigError('keys.kek must be a string');

    const readWith = (keys as { readWith?: unknown }).readWith ?? [];

    if (!Array.isArray(readWith)) {
      throw new AuditConfigError('keys.readWith must be a list of { kek, kekId }');
    }

    const ids = [(keys as { kekId?: string }).kekId ?? DEFAULT_KEK_ID];

    for (const other of readWith as unknown[]) {
      const { kek, kekId } = (other ?? {}) as { kek?: unknown; kekId?: unknown };

      if (typeof kek !== 'string' || typeof kekId !== 'string' || kekId === '') {
        throw new AuditConfigError('keys.readWith must be a list of { kek, kekId }');
      }

      if (ids.includes(kekId)) {
        throw new AuditConfigError(`keys: the KEK id ${kekId} is given twice`);
      }

      ids.push(kekId);
    }

    if (options.database.keyStore === undefined) {
      throw new AuditConfigError('This database adapter has no key store: pass keys as a KeyStore');
    }
  }
}

/** `keys: { kek }` keeps the keys in `database`: with split storage, the app's database. */
export async function keyStoreOf<Tx>(options: AuditeurOptions<Tx>): Promise<KeyStore<unknown>> {
  const keys = options.keys;

  if (!('kek' in keys)) return keys as KeyStore<unknown>;

  const readWith = await Promise.all(
    (keys.readWith ?? []).map((other) => importKek(other.kek, other.kekId)),
  );

  return (options.database as DatabaseAdapter<unknown>).keyStore!(
    await importKek(keys.kek, keys.kekId),
    readWith,
  );
}

/** A pack that points at what the log cannot show is a setup error; a short retention, a warning. */
export function reportPacks(check: PackCheck): void {
  const problems = checkPacks(check);
  const errors = problems.filter((problem) => problem.level === 'error');

  function line(problem: PackProblem): string {
    return `${problem.pack}${problem.control === undefined ? '' : ` ${problem.control}`}: ${problem.message}`;
  }

  if (errors.length > 0) {
    throw new AuditConfigError(
      `The compliance packs do not fit this setup:\n- ${errors.map(line).join('\n- ')}`,
    );
  }

  for (const problem of problems) console.warn(`auditeur: ${line(problem)}`);
}

export function watchMutations<Tx>(options: AuditeurOptions<Tx>): void {
  const dev = options.dev;

  if (typeof dev !== 'object' || dev.auditedTables === undefined) return;

  if (options.database.watchMutations === undefined) {
    throw new AuditConfigError(
      'dev.auditedTables needs an adapter that sees the app’s queries, such as @auditeur/postgres',
    );
  }

  options.database.watchMutations({
    auditedTables: dev.auditedTables,
    onMissing: dev.onMissing ?? 'warn',
  });
}

export function checkStorage<Tx>(options: AuditeurOptions<Tx>, sealing: SealingMode): void {
  if (options.storage === undefined) return;

  const { database } = options;
  const log = (options.storage as { log?: unknown }).log;

  if (typeof log !== 'object' || log === null) {
    throw new AuditConfigError('storage must be { log }: the adapter of the log database');
  }

  if (log === database) {
    throw new AuditConfigError(
      'storage.log is the same adapter as database: pass the log database as storage.log',
    );
  }

  if (
    database.insertIntake === undefined ||
    database.intake === undefined ||
    database.deleteIntake === undefined ||
    database.intakeHealth === undefined ||
    database.forgetKeys === undefined ||
    database.destroySubjectKeys === undefined
  ) {
    throw new AuditConfigError('storage.log needs a database adapter with an outbox');
  }

  if (sealing === 'inline') {
    throw new AuditConfigError(
      'storage.log cannot seal inline: entries are sealed in the log database, after forward()',
    );
  }
}

export function checkSealing(sealing: SealingMode, capabilities: AdapterCapabilities): void {
  if (sealing !== 'deferred' && sealing !== 'inline') {
    throw new AuditConfigError('sealing must be deferred or inline');
  }

  if (sealing === 'inline' && capabilities.sealing === 'deferred') {
    throw new AuditConfigError('This database adapter cannot seal inline');
  }
}

export function checkIntegrityOptions(policy: CheckpointPolicy, anchors: readonly Anchor[]): void {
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

/**
 * The app's events, without one that is extended in the same list, so an app can pass
 * `{ ...betterAuthEvents(plugins), MyRoleUpdated }`.
 */
export function ownEvents<E extends EventHandle>(list: readonly E[]): E[] {
  const extended = new Set(list.map(baseOf).filter((base, index) => base !== list[index]));

  return list.filter((event) => !extended.has(event));
}

export function registerEvents(list: readonly EventHandle[]): Set<EventHandle> {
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
