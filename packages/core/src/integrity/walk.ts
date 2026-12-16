import { indexColumnsOf } from '~/pipeline/index.ts';
import { sealHash, sha256Hex } from '~/seal-hash.ts';
import type { ChainLink, Checkpoint, IndexColumns, PurgeRecord } from '~/adapter.ts';
import type { Json } from '~/canonicalize.ts';
import { checkpointSignatureValid } from './checkpoint.ts';
import { purgeSignatureValid } from './records.ts';
import type { VerifyingKey } from './signing.ts';

/** Something `verify()` or `verifyBundle()` found wrong. */
export type VerifyProblem =
  /** Seals are missing: the chain jumps from `from - 1` to `to + 1`. */
  | { kind: 'sequence_gap'; from: number; to: number }
  /** A seal's `prevHash` is not the hash of the seal before it. */
  | { kind: 'chain_broken'; sequence: number; eventId: string }
  /** A seal's hash is not what its fields hash to. */
  | { kind: 'hash_mismatch'; sequence: number; eventId: string }
  /** The stored body does not hash to its `bodyHash`, or names another entry. */
  | { kind: 'body_mismatch'; sequence: number; eventId: string }
  /** A seal whose entry is gone. */
  | { kind: 'event_missing'; sequence: number; eventId: string }
  /** Two stored rows for one sealed entry: one of them was added behind the adapter's back. */
  | { kind: 'duplicate_entry'; sequence: number; eventId: string }
  /** A search column says something the body does not. */
  | { kind: 'projection_mismatch'; sequence: number; eventId: string; column: string }
  /** The tenant's head does not match its newest seal. */
  | { kind: 'head_mismatch'; sequence: number }
  /** A checkpoint signs a hash the chain does not have at that sequence. */
  | { kind: 'checkpoint_mismatch'; sequence: number }
  /** A checkpoint covers sequences the chain no longer has: seals were cut off the end. */
  | { kind: 'chain_truncated'; sequence: number }
  | { kind: 'checkpoint_signature_invalid'; sequence: number; keyId: string }
  | { kind: 'checkpoint_unknown_key'; sequence: number; keyId: string }
  /** A purge record that does not verify: the entries it lists count as missing. */
  | { kind: 'purge_signature_invalid'; purgeId: string; keyId: string }
  | { kind: 'purge_unknown_key'; purgeId: string; keyId: string }
  /** The newest seals have gone unsigned for longer than the checkpoint policy allows. */
  | { kind: 'checkpoint_overdue'; fromSequence: number }
  /** An anchor has no copy of a checkpoint older than one it does have. */
  | { kind: 'anchor_missing'; anchor: string; sequence: number }
  /** An anchor's copy differs from the database's checkpoint. */
  | { kind: 'anchor_disagrees'; anchor: string; sequence: number }
  /** An anchor holds a validly signed checkpoint the database does not have. */
  | { kind: 'checkpoint_missing'; anchor: string; sequence: number }
  | { kind: 'unsealed_too_old'; eventId: string; ageMs: number }
  /** A bundle line could not be read. */
  | { kind: 'bundle_malformed'; line: number; reason: string };

/** Stops a badly broken chain from filling memory with problems. */
const MAX_PROBLEMS = 1000;

export class Problems {
  readonly list: VerifyProblem[] = [];
  truncated = false;

  add(problem: VerifyProblem): void {
    if (this.list.length < MAX_PROBLEMS) this.list.push(problem);
    else this.truncated = true;
  }
}

const COLUMNS: readonly (keyof IndexColumns)[] = [
  'action',
  'actorType',
  'actorId',
  'affectedUserId',
  'targetType',
  'targetId',
  'outcome',
  'changedFields',
  'requestId',
  'callId',
  'agentId',
  'agentName',
  'country',
  'occurredAt',
  'idempotencyKey',
  'tier',
];

export interface WalkOptions {
  tenantId: string;
  /** The first sequence the walk expects. */
  from: number;
  /**
   * The hash at `from - 1`, when the caller knows it: the first link's `prevHash` is then
   * checked too.
   */
  startHash?: string | null | undefined;
  /** Checkpoints by sequence, to compare with the link at each. */
  checkpoints: ReadonlyMap<number, Checkpoint>;
  /** Sequences that signed purge records list: their entries may be gone. */
  purged?: PurgedSequences;
  /**
   * Keep the seals whose entry is missing and no record explains in `unexplained`, instead of
   * reporting them: the caller reads the purge records again, then calls `settle()`.
   */
  deferMissing?: boolean;
  problems: Problems;
}

/** The sequences of valid purge records, looked up by binary search. */
export class PurgedSequences {
  private readonly ranges: Array<readonly [number, number]>;

  constructor(records: Iterable<Pick<PurgeRecord, 'ranges'>>) {
    const sorted = [...records].flatMap((record) => record.ranges).sort((a, b) => a[0] - b[0]);

    // Merged, so the search works when records overlap: a later purge can list rows an
    // earlier one listed but did not get to delete.
    this.ranges = [];

    for (const range of sorted) {
      const last = this.ranges.at(-1);

      if (last !== undefined && range[0] <= last[1] + 1) {
        this.ranges[this.ranges.length - 1] = [last[0], Math.max(last[1], range[1])];
      } else {
        this.ranges.push(range);
      }
    }
  }

  has(sequence: number): boolean {
    let low = 0;
    let high = this.ranges.length - 1;

    while (low <= high) {
      const middle = (low + high) >> 1;
      const [first, last] = this.ranges[middle]!;

      if (sequence < first) high = middle - 1;
      else if (sequence > last) low = middle + 1;
      else return true;
    }

    return false;
  }
}

/**
 * Splits purge records into those that verify and those that do not. Without keys none can be
 * checked: they are all taken, and the caller says so in a note.
 */
export async function checkPurgeRecords(
  records: readonly PurgeRecord[],
  keys: ReadonlyMap<string, VerifyingKey>,
  problems: Problems,
): Promise<PurgeRecord[]> {
  if (keys.size === 0) return [...records];

  const valid: PurgeRecord[] = [];

  for (const record of records) {
    const key = keys.get(record.keyId);
    const at = { purgeId: record.purgeId, keyId: record.keyId };

    if (key === undefined) {
      problems.add({ kind: 'purge_unknown_key', ...at });
    } else if (!(await purgeSignatureValid(key, record))) {
      problems.add({ kind: 'purge_signature_invalid', ...at });
    } else {
      valid.push(record);
    }
  }

  return valid;
}

/** Where a problem was found. */
interface At {
  sequence: number;
  eventId: string;
}

/** A link's hashes as recomputed: `null` when there is no entry, or it cannot be hashed. */
interface Digests {
  sealHash: string | null;
  bodyHash: string | null;
}

function digestsOf(tenantId: string): (link: ChainLink) => Promise<Digests> {
  return async (link) => {
    const { entry } = link;

    if (entry === null) return { sealHash: null, bodyHash: null };

    const bodyHash = sha256Hex(entry.body);
    let sealed: string | null;

    try {
      sealed = await sealHash({
        tenantId,
        sequence: link.sequence,
        eventId: link.eventId,
        recordedAt: entry.recordedAt,
        bodyHash: entry.bodyHash,
        prevHash: link.prevHash,
      });
    } catch {
      sealed = null;
    }

    return { sealHash: sealed, bodyHash: await bodyHash };
  };
}

/**
 * Checks a tenant's seals in order, one at a time, holding only the previous hash. The same
 * checks run on the database (`verify()`) and on a bundle (`verifyBundle()`).
 */
export class ChainWalker {
  checked = 0;
  /** Seals whose entry was deleted by a signed purge. */
  purged = 0;
  private expected: number;
  private prevHash: string | null;
  /** The first link's `prevHash` cannot be checked: the caller did not know the hash before it. */
  private startUnknown: boolean;

  /**
   * `startHash` is the hash at `from - 1`, when the caller knows it: the first link's
   * `prevHash` is then checked too. `checkpoints` are by sequence.
   */
  private readonly tenantId: string;
  private readonly checkpoints: ReadonlyMap<number, Checkpoint>;
  private readonly purgedSequences: PurgedSequences | undefined;
  private readonly problems: Problems;
  private readonly deferMissing: boolean;
  /** Seals with no entry that no purge record explained, when `deferMissing` is set. */
  readonly unexplained: At[] = [];

  /** Reports the missing entries `purged` does not explain, and counts the ones it does. */
  settle(purged: PurgedSequences): void {
    for (const at of this.unexplained) {
      if (purged.has(at.sequence)) this.purged += 1;
      else this.problems.add({ kind: 'event_missing', ...at });
    }

    this.unexplained.length = 0;
  }

  constructor(options: WalkOptions) {
    this.deferMissing = options.deferMissing ?? false;
    this.tenantId = options.tenantId;
    this.checkpoints = options.checkpoints;
    this.purgedSequences = options.purged;
    this.problems = options.problems;

    this.expected = options.from;
    this.prevHash = options.from === 1 ? null : (options.startHash ?? null);
    this.startUnknown = options.from > 1 && options.startHash === undefined;
  }

  /** The hash of the last link walked. */
  get lastHash(): string | null {
    return this.prevHash;
  }

  /** The next sequence expected. */
  get next(): number {
    return this.expected;
  }

  /** `projection`: also compare the search columns with the body (not in bundles). */
  async walk(link: ChainLink, projection: boolean): Promise<void> {
    await this.walkAll([link], projection);
  }

  /**
   * Walks links in order. Their hashes are computed together first: one at a time, each
   * digest's wait would cost more than the digest itself.
   */
  async walkAll(links: readonly ChainLink[], projection: boolean): Promise<void> {
    const digests = await Promise.all(links.map(digestsOf(this.tenantId)));

    for (const [index, link] of links.entries()) this.walkOne(link, digests[index]!, projection);
  }

  private walkOne(link: ChainLink, digests: Digests, projection: boolean): void {
    if (link.sequence !== this.expected) {
      if (link.sequence < this.expected) {
        // A second row for one seal: an entry stored twice, so readers may see either copy.
        this.problems.add({
          kind: 'duplicate_entry',
          sequence: link.sequence,
          eventId: link.eventId,
        });

        return;
      }

      this.problems.add({ kind: 'sequence_gap', from: this.expected, to: link.sequence - 1 });
    } else if (!this.startUnknown && link.prevHash !== this.prevHash) {
      this.problems.add({ kind: 'chain_broken', sequence: link.sequence, eventId: link.eventId });
    }

    this.startUnknown = false;
    this.checked += 1;
    this.checkEntry(link, digests, projection);

    const checkpoint = this.checkpoints.get(link.sequence);

    if (checkpoint !== undefined && checkpoint.headHash !== link.hash) {
      this.problems.add({ kind: 'checkpoint_mismatch', sequence: link.sequence });
    }

    this.prevHash = link.hash;
    this.expected = link.sequence + 1;
  }

  private checkEntry(link: ChainLink, digests: Digests, projection: boolean): void {
    const { entry } = link;
    const at = { sequence: link.sequence, eventId: link.eventId };

    if (entry === null) {
      if (this.purgedSequences?.has(link.sequence) === true) this.purged += 1;
      else if (this.deferMissing) this.unexplained.push(at);
      else this.problems.add({ kind: 'event_missing', ...at });

      return;
    }

    if (digests.sealHash !== link.hash) this.problems.add({ kind: 'hash_mismatch', ...at });

    const body = parseBody(entry.body);

    if (
      digests.bodyHash !== entry.bodyHash ||
      body === null ||
      body.id !== link.eventId ||
      body.tenantId !== this.tenantId
    ) {
      this.problems.add({ kind: 'body_mismatch', ...at });

      return;
    }

    if (projection) this.checkProjection(body, entry.index, at);
  }

  private checkProjection(body: Record<string, Json>, stored: IndexColumns, at: At): void {
    let expected: IndexColumns;

    try {
      expected = indexColumnsOf(body);
    } catch {
      this.problems.add({ kind: 'projection_mismatch', ...at, column: 'body' });

      return;
    }

    for (const column of COLUMNS) {
      if (JSON.stringify(expected[column]) !== JSON.stringify(stored[column])) {
        this.problems.add({ kind: 'projection_mismatch', ...at, column });
      }
    }
  }

  /** Call after the last link: reports seals missing before `to`. */
  finish(to: number): void {
    if (this.expected <= to) this.problems.add({ kind: 'sequence_gap', from: this.expected, to });
  }
}

/** Checks each checkpoint's signature against the key it names. */
export async function checkSignatures(
  checkpoints: Iterable<Checkpoint>,
  keys: ReadonlyMap<string, VerifyingKey>,
  problems: Problems,
): Promise<void> {
  for (const checkpoint of checkpoints) {
    const key = keys.get(checkpoint.keyId);
    const at = { sequence: checkpoint.sequence, keyId: checkpoint.keyId };

    if (key === undefined) {
      problems.add({ kind: 'checkpoint_unknown_key', ...at });
    } else if (!(await checkpointSignatureValid(key, checkpoint))) {
      problems.add({ kind: 'checkpoint_signature_invalid', ...at });
    }
  }
}

function parseBody(bytes: Uint8Array): Record<string, Json> | null {
  try {
    const value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) as unknown;

    if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
      return value as Record<string, Json>;
    }

    return null;
  } catch {
    return null;
  }
}
