import { currentStore, newStore } from '~/context.ts';
import { decodeEntry } from '~/decode.ts';
import { AuditAdapterError, AuditConfigError, AuditError, AuditValidationError } from '~/errors.ts';
import { baseOf } from '~/events/index.ts';
import { ulid } from '~/ulid.ts';
import type { DatabaseAdapter, InsertResult, KeyStore, Recorded } from '~/adapter.ts';
import type { AuditeurOptions, AuditWriter, SealingMode } from '~/auditeur-types.ts';
import type { ContextStore } from '~/context.ts';
import type { AuditContext, AuditEvent, EventHandle, StagedEntry } from '~/events/index.ts';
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
  /** Where entries are sealed and read: `storage.remote`, else `database`. */
  db: DatabaseAdapter<unknown>;
}

export interface Writer<Tx> {
  /** The write methods, with `context` bound in, or reading the current context when `null`. */
  bind(context: AuditContext | null): AuditWriter<Tx>;
  /** The entry that records a lifecycle change, built to be written in the change's transaction. */
  record(event: AuditEvent, input: Record<string, unknown>, tenantId: string): Promise<Recorded>;
}

interface Links {
  batchId: string | null;
  causedBy: (cause: Built) => string | null;
}

interface Staged extends StagedEntry {
  readonly prepared: Prepared;
}

const NO_LINKS: Links = { batchId: null, causedBy: () => null };

const STAGED = new WeakSet<StagedEntry>();

export function createWriter<Tx>(deps: WriterDeps<Tx>): Writer<Tx> {
  const { options, events, sealing, db } = deps;
  const { database } = options;
  const capabilities = database.capabilities;
  // With split storage, `database` is only the outbox.
  const remote = options.storage?.remote;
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
    if (capabilities.maxBatch !== null && prepared.length > capabilities.maxBatch) {
      throw new AuditAdapterError(
        `This adapter takes at most ${capabilities.maxBatch} entries at once, not ${prepared.length}`,
      );
    }

    const store = await deps.keyStore();
    const built: Built[] = [];
    // The keys are in the remote store, which knows nothing of the app's transaction.
    const keyTx = remote === undefined ? tx : null;

    for (const [index, item] of prepared.entries()) {
      const causedBy = index === 0 ? null : links.causedBy(built[0]!);

      built.push(
        await build({
          prepared: item,
          keyStore: store,
          tx: keyTx,
          resolvers: options,
          causedBy,
          batchId: links.batchId,
        }),
      );
    }

    if (
      prepared.length === 1 &&
      (await heldBack(db, { tx: keyTx, prepared: prepared[0]!, store }))
    ) {
      // Counted, not written: the window's summary entry will hold it.
      return [{ ...built[0]!.entry, recordedAt: await db.now(), seal: null } as AuditEntry];
    }

    let results: InsertResult[];

    try {
      if (remote === undefined) {
        results = await database.insert(
          tx as Tx | null,
          built.map((item) => item.row),
          { seal: sealing === 'inline' },
        );
      } else {
        results = await database.insertIntake!(
          tx as Tx | null,
          built.map((item) => item.row),
        );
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
        if (!result.inserted) return decodeEntry(result.entry, store, { tx: keyTx });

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

  function bind(bound: AuditContext | null): AuditWriter<Tx> {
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
      causedBy: null,
      batchId: null,
    });

    return { entry: item.row, seal: sealing === 'inline' };
  }

  return { bind, record };
}
