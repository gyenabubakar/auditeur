import { currentStore, newStore } from '~/context.ts';
import { decodeEntry } from '~/decode.ts';
import { AuditAdapterError, AuditConfigError, AuditError, AuditValidationError } from '~/errors.ts';
import { baseOf } from '~/events/index.ts';
import { ulid } from '~/ulid.ts';
import type { DatabaseAdapter, InsertResult, KeyStore, Recorded } from '~/adapter.ts';
import type {
  AuditeurOptions,
  AuditInstance,
  BatchInput,
  LinkedInput,
  SealingMode,
} from '~/auditeur-types.ts';
import type { ContextStore } from '~/context.ts';
import type {
  AuditContext,
  AuditEvent,
  DenyInput,
  EventDef,
  EventHandle,
  LogInput,
  StagedEntry,
  StageInput,
} from '~/events/index.ts';
import type { AuditEntry } from '~/types.ts';
import { build } from './build.ts';
import { heldBack } from './coalesce.ts';
import { prepare } from './prepare.ts';
import { unmarkedFields } from './unmarked.ts';
import type { Built, Prepared, PrepareRequest } from './types.ts';

export interface WriterDeps<Tx> {
  options: AuditeurOptions<Tx>;
  /** Every event the instance writes, its own and the built-in ones. */
  events: ReadonlySet<EventHandle>;
  sealing: SealingMode;
  keyStore(): Promise<KeyStore<unknown>>;
}

/** The write methods by event: what `audit.log.Event()` and the integrations call. */
export interface EventWriter<Tx> extends AuditInstance {
  log<D extends EventDef>(event: AuditEvent<D>, input: LogInput<D, Tx>): Promise<AuditEntry>;
  deny<D extends EventDef>(event: AuditEvent<D>, input: DenyInput<D>): Promise<AuditEntry>;
  stage<D extends EventDef>(event: AuditEvent<D>, input: StageInput<D>): Promise<StagedEntry>;
  logLinked(input: LinkedInput<Tx>): Promise<AuditEntry[]>;
  logBatch(input: BatchInput<Tx>): Promise<AuditEntry[]>;
}

export interface Writer<Tx> {
  /** The write methods, with `context` bound in, or reading the current context when `null`. */
  bind(context: AuditContext | null): EventWriter<Tx>;
  /** The entry that records a lifecycle change, built to be written in the change's transaction. */
  record(event: AuditEvent, input: Record<string, unknown>, tenantId: string): Promise<Recorded>;
}

interface Links {
  /** The first entry is the cause of the others. */
  linked: boolean;
  batchId: string | null;
  causedBy: (cause: Built) => string | null;
}

interface Staged extends StagedEntry {
  readonly prepared: Prepared;
}

const NO_LINKS: Links = { linked: false, batchId: null, causedBy: () => null };

const STAGED = new WeakSet<StagedEntry>();

export function createWriter<Tx>(deps: WriterDeps<Tx>): Writer<Tx> {
  const { options, events, sealing } = deps;
  // With split storage too: the outbox, the keys and the coalescing counters are all here, so a
  // write needs only this database and its transaction.
  const database = options.database as DatabaseAdapter<unknown>;
  const capabilities = database.capabilities;
  const defaultTier = options.retention?.default ?? null;
  const split = options.storage !== undefined;
  const warned = new Set<string>();

  // From an extended event's original to the extension registered in its place.
  const extensions = new Map(
    [...events].filter((event) => baseOf(event) !== event).map((event) => [baseOf(event), event]),
  );

  /** The registered event that writes `event`: itself, or its extension. */
  function registered(event: EventHandle): EventHandle {
    const used = events.has(event) ? event : extensions.get(event);

    if (used === undefined) {
      throw new AuditConfigError(`${event.action} is not in this instance's events`);
    }

    return used;
  }

  async function prepareFor(request: Omit<PrepareRequest, 'defaultTenant'>): Promise<Prepared> {
    const event = registered(request.event);
    const prepared = await prepare({ ...request, event, defaultTenant: options.tenant?.default });

    if (options.dev !== undefined && options.dev !== false) {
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
    if (tx === null && database.ownTransaction !== undefined) {
      return database.ownTransaction((own) => writeIn(own, prepared, links));
    }

    return writeIn(tx, prepared, links);
  }

  async function writeIn(tx: unknown, prepared: Prepared[], links: Links): Promise<AuditEntry[]> {
    if (capabilities.maxBatch !== null && prepared.length > capabilities.maxBatch) {
      throw new AuditAdapterError(
        `This adapter takes at most ${capabilities.maxBatch} entries at once, not ${prepared.length}`,
      );
    }

    const store = await deps.keyStore();
    const built: Built[] = [];

    for (const [index, item] of prepared.entries()) {
      const causedBy = index === 0 ? null : links.causedBy(built[0]!);

      built.push(
        await build({
          prepared: item,
          keyStore: store,
          tx,
          resolvers: options,
          defaultTier,
          causedBy,
          batchId: links.batchId,
        }),
      );
    }

    if (
      prepared.length === 1 &&
      (await heldBack(database, { tx, prepared: prepared[0]!, store }))
    ) {
      // Counted, not written: the window's summary entry will hold it.
      return [{ ...built[0]!.entry, recordedAt: await database.now(tx), seal: null } as AuditEntry];
    }

    function insertRows(rows: Built['row'][]): Promise<InsertResult[]> {
      if (split) return database.insertIntake!(tx, rows);

      return database.insert(tx, rows, { seal: sealing === 'inline' });
    }

    let results: InsertResult[];

    try {
      const rows = built.map((item) => item.row);

      if (links.linked && rows[0]!.index.idempotencyKey !== null) {
        // A cause that was already written (a retry) has effects already: writing them again
        // would point at a cause that does not exist, so they are left out.
        results = await insertRows(rows.slice(0, 1));

        if (results[0]!.inserted) results.push(...(await insertRows(rows.slice(1))));
      } else {
        results = await insertRows(rows);
      }
    } catch (error) {
      // The adapter's own errors, such as a config error about its tables, pass through.
      if (error instanceof AuditError) throw error;

      throw new AuditAdapterError(`The database adapter failed to insert: ${String(error)}`, {
        cause: error,
      });
    }

    return Promise.all(
      results.map((result, index) => {
        if (!result.inserted) return decodeEntry(result.entry, store, { tx });

        return {
          ...built[index]!.entry,
          occurredAt: built[index]!.entry.occurredAt ?? result.entry.recordedAt,
          recordedAt: result.entry.recordedAt,
          seal: result.entry.seal,
        };
      }),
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

  function stagedOf(entry: StagedEntry): Prepared {
    if (!STAGED.has(entry)) throw new AuditValidationError('Pass entries returned by stage()');

    registered(entry.event);

    return (entry as Staged).prepared;
  }

  function bind(bound: AuditContext | null): EventWriter<Tx> {
    function store(): ContextStore {
      const current = currentStore();

      return bound === null ? (current ?? newStore({})) : newStore(bound, current);
    }

    return {
      has: (event) => events.has(event) || extensions.has(event),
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

        return write(tx, prepared, {
          linked: true,
          batchId: null,
          causedBy: (cause) => cause.row.id,
        });
      },

      async logBatch(input) {
        const prepared = input.entries.map(stagedOf);

        if (prepared.length === 0) return [];

        const tx = txOf(
          input.tx,
          prepared.map((item) => item.event),
        );

        return write(tx, prepared, { linked: false, batchId: ulid(), causedBy: () => null });
      },
    };
  }

  async function record(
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
      keyStore: await deps.keyStore(),
      tx: null,
      resolvers: options,
      defaultTier,
      causedBy: null,
      batchId: null,
    });

    return { entry: item.row, seal: sealing === 'inline' };
  }

  return { bind, record };
}
