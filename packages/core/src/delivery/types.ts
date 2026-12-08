import type { Checkpoint } from '~/adapter.ts';
import type { AuditEntryView } from '~/query/view.ts';

/** Entries sent to a destination in one call, from one tenant's sealed chain, in order. */
export interface DeliveryBatch {
  tenantId: string;
  /** The stream, or `alert:<rule id>` for an alert. */
  streamId: string;
  /** Decrypted as the stream's `pii` setting says; `sensitive()` values stay masked. */
  entries: AuditEntryView[];
  /** The sequence of the first and last entry. */
  fromSequence: number;
  toSequence: number;
  /** The signed checkpoint at `toSequence`, when there is one: proof of the batch's end. */
  checkpoint: Checkpoint | null;
}

/**
 * Where a stream or an alert sends entries. `send` resolving means the destination has them:
 * the stream's cursor moves past them. Throwing means it does not: they are sent again later.
 * Delivery is at least once, so a receiver must drop entries it already has, by `entry.id`.
 */
export interface Destination {
  readonly type: string;
  send(batch: DeliveryBatch): Promise<void>;
}

/**
 * A destination as data, so a stream can store it (encrypted: it holds credentials) and build
 * it again: `type` names a built-in destination, `config` holds its options as JSON.
 */
export interface DestinationSpec {
  type: string;
  config: Record<string, unknown>;
}

/** A built-in destination: it sends, and it can be stored by a stream. */
export interface StorableDestination extends Destination {
  readonly spec: DestinationSpec;
}
