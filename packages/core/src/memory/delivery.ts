import { AuditValidationError } from '~/errors.ts';
import type {
  AlertState,
  CoalesceWindow,
  DatabaseAdapter,
  Recorded,
  StoredEntry,
  Stream,
} from '~/adapter.ts';
import { MemoryTx } from './tx.ts';

/** What streams, alerts and coalescing need of the memory adapter's state. */
export interface DeliveryState {
  clock(): Date;
  /** Tenants with a sealed entry. */
  tenants(): string[];
  /** The tenant's last sealed sequence. 0 before the first. */
  headOf(tenantId: string): number;
  /** Inserts the entry in a transaction of its own. */
  record(recorded: Recorded): Promise<StoredEntry>;
  /** Puts the entry in the outbox. */
  outbox(recorded: Recorded): Promise<void>;
}

type Delivery = Pick<
  DatabaseAdapter<MemoryTx>,
  | 'createStream'
  | 'updateStream'
  | 'deleteStream'
  | 'streams'
  | 'claimStreams'
  | 'streamDelivered'
  | 'streamFailed'
  | 'streamLag'
  | 'tenants'
  | 'alertState'
  | 'setAlertState'
  | 'coalesce'
  | 'closedCoalesceWindows'
  | 'closeCoalesceWindow'
>;

/** Streams, alert state and coalescing windows, in memory. */
export function memoryDelivery(state: DeliveryState): Delivery {
  const streams = new Map<string, Stream>();
  const alerts = new Map<string, AlertState>();
  const windows = new Map<string, CoalesceWindow>();

  function now(): string {
    return state.clock().toISOString();
  }

  function copy(stream: Stream): Stream {
    return structuredClone(stream);
  }

  return {
    async createStream(request) {
      const id = key(request.stream.tenantId, request.stream.streamId);

      if (streams.has(id)) {
        throw new AuditValidationError(`Stream ${request.stream.streamId} already exists`);
      }

      await state.record(request);

      const stream: Stream = {
        ...structuredClone(request.stream),
        status: 'active',
        failures: 0,
        lastError: null,
        lastDeliveredAt: null,
        nextAttemptAt: null,
        createdAt: now(),
      };

      streams.set(id, stream);

      return copy(stream);
    },

    async updateStream(request) {
      const stream = streams.get(key(request.tenantId, request.streamId));

      if (stream === undefined) return null;

      await state.record(request);
      Object.assign(stream, structuredClone(request.change));

      // Resumed or replayed: try again now, from a clean slate.
      if (request.change.status === 'active' || request.change.cursor !== undefined) {
        stream.failures = 0;
        stream.nextAttemptAt = null;
      }

      return copy(stream);
    },

    async deleteStream(request) {
      const id = key(request.tenantId, request.streamId);

      if (!streams.has(id)) return false;

      await state.record(request);
      streams.delete(id);

      return true;
    },

    async streams(tenantId) {
      return [...streams.values()]
        .filter((stream) => stream.tenantId === tenantId)
        .sort((a, b) => a.streamId.localeCompare(b.streamId))
        .map(copy);
    },

    async claimStreams(query) {
      const claimed = [...streams.values()]
        .filter(
          (stream) =>
            stream.status !== 'paused' &&
            state.headOf(stream.tenantId) > stream.cursor &&
            (stream.nextAttemptAt === null || stream.nextAttemptAt <= query.now),
        )
        .sort(
          (a, b) =>
            (a.nextAttemptAt ?? '').localeCompare(b.nextAttemptAt ?? '') ||
            (a.lastDeliveredAt ?? '').localeCompare(b.lastDeliveredAt ?? '') ||
            key(a.tenantId, a.streamId).localeCompare(key(b.tenantId, b.streamId)),
        )
        .slice(0, query.limit);

      for (const stream of claimed) stream.nextAttemptAt = query.until;

      return claimed.map(copy);
    },

    async streamDelivered(delivered) {
      const stream = streams.get(key(delivered.tenantId, delivered.streamId));

      if (stream === undefined || stream.cursor !== delivered.from) return false;

      stream.cursor = delivered.to;
      stream.failures = 0;
      stream.lastError = null;
      stream.nextAttemptAt = null;

      if (stream.status === 'failing') stream.status = 'active';

      if (delivered.sent) stream.lastDeliveredAt = now();

      return true;
    },

    async streamFailed(failed) {
      const stream = streams.get(key(failed.tenantId, failed.streamId));

      if (stream === undefined || stream.cursor !== failed.from) return;

      if (failed.recorded !== null) await state.record(failed.recorded);

      stream.failures += 1;
      stream.lastError = failed.error;
      stream.nextAttemptAt = failed.nextAttemptAt;

      if (failed.recorded !== null) stream.status = 'failing';
    },

    async streamLag(limit) {
      return [...streams.values()]
        .map((stream) => ({
          tenantId: stream.tenantId,
          streamId: stream.streamId,
          status: stream.status,
          failures: stream.failures,
          lastError: stream.lastError,
          lastDeliveredAt: stream.lastDeliveredAt,
          behind: state.headOf(stream.tenantId) - stream.cursor,
        }))
        .filter((lag) => lag.status !== 'active' || lag.behind > 0)
        .sort(
          (a, b) =>
            b.behind - a.behind ||
            key(a.tenantId, a.streamId).localeCompare(key(b.tenantId, b.streamId)),
        )
        .slice(0, limit);
    },

    async tenants(options) {
      return state
        .tenants()
        .filter((tenantId) => options.after === null || tenantId > options.after)
        .sort()
        .slice(0, options.limit);
    },

    async alertState(tenantId, ruleId) {
      const found = alerts.get(key(tenantId, ruleId));

      return found === undefined ? null : { ...found };
    },

    async setAlertState(alert) {
      alerts.set(key(alert.tenantId, alert.ruleId), { ...alert });
    },

    async coalesce(tx, hit) {
      const id = [hit.tenantId, hit.action, hit.keyHash, hit.windowStart].join('\u0000');
      const at = now();
      const window = windows.get(id);

      if (window === undefined) {
        windows.set(id, { ...hit, count: 1, firstAt: at, lastAt: at });
      } else {
        window.count += 1;
        window.lastAt = at;
      }

      // Counted with the write: a write that rolls back is not counted.
      if (tx instanceof MemoryTx) {
        tx.onRollback.push(() => {
          const counted = windows.get(id);

          if (counted === undefined) return;

          if (counted.count <= 1) windows.delete(id);
          else counted.count -= 1;
        });
      }

      return windows.get(id)!.count;
    },

    async closedCoalesceWindows(options) {
      return [...windows.values()]
        .filter((window) => window.windowEnd <= options.before)
        .sort((a, b) => a.windowEnd.localeCompare(b.windowEnd))
        .slice(0, options.limit)
        .map((window) => ({ ...window }));
    },

    async closeCoalesceWindow(request) {
      const { window } = request;
      const id = [window.tenantId, window.action, window.keyHash, window.windowStart].join(
        '\u0000',
      );

      if (windows.get(id)?.count !== window.count) return;

      if (request.recorded !== null) {
        await (request.outbox ? state.outbox(request.recorded) : state.record(request.recorded));
      }

      windows.delete(id);
    },
  };
}

function key(tenantId: string, id: string): string {
  return `${tenantId}\u0000${id}`;
}
