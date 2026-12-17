import { toBase64Url } from '~/encoding.ts';
import { AuditError, AuditValidationError } from '~/errors.ts';
import type { ChainLink, Checkpoint, DatabaseAdapter, PurgeRecord } from '~/adapter.ts';
import { allCheckpoints } from './verify.ts';
import type { PublicJwk, VerifyingKey } from './signing.ts';

const BUNDLE_VERSION = 1;

export interface ExportBundleOptions {
  tenantId: string;
  /** The first sequence. Defaults to 1. */
  from?: number;
  /** The last sequence. Defaults to the newest seal; extended to the next checkpoint. */
  to?: number;
  /** Export the smallest range that proves this one entry. Not with `from` or `to`. */
  eventId?: string;
}

/** The lines of a bundle (spec section 10), in the order they are written. */
export type BundleLine =
  | {
      type: 'auditeur.bundle';
      v: 1;
      tenantId: string;
      from: number;
      to: number;
      createdAt: string;
    }
  | { type: 'key'; jwk: PublicJwk }
  | ({ type: 'checkpoint' } & Checkpoint)
  /** A signed purge record that lists sequences in the range: their entries are gone on purpose. */
  | ({ type: 'purge' } & PurgeRecord)
  | {
      type: 'link';
      sequence: number;
      eventId: string;
      prevHash: string | null;
      hash: string;
      sealedAt: string;
      /** `null` when the entry is gone from the database. */
      entry: { recordedAt: string; bodyHash: string; body: string } | null;
    };

const PAGE = 1000;

/**
 * A tenant's entries, seals, the checkpoints that cover them and the keys that signed those,
 * as NDJSON lines. Bodies are as stored: only `pii` and `sensitive` values are encrypted.
 * Anyone can check it with `verifyBundle()`.
 */
export async function* exportBundle(
  db: DatabaseAdapter<unknown>,
  keys: ReadonlyMap<string, VerifyingKey>,
  options: ExportBundleOptions,
): AsyncGenerator<string> {
  const { tenantId } = options;
  const [from, wanted] = await rangeOf(db, options);
  const [cover] = await db.checkpoints(tenantId, {
    fromSequence: wanted,
    toSequence: null,
    limit: 1,
  });
  const to = cover?.sequence ?? wanted;
  const checkpoints = await allCheckpoints(db, tenantId, { fromSequence: from, toSequence: to });

  const purges = (await db.purgeRecords(tenantId)).filter(
    (record) =>
      record.tenantId === tenantId &&
      record.ranges.some((range) => range[0] <= to && range[1] >= from),
  );

  yield line({
    type: 'auditeur.bundle',
    v: BUNDLE_VERSION,
    tenantId,
    from,
    to,
    createdAt: await db.now(),
  });

  for (const keyId of new Set([...checkpoints, ...purges].map((signed) => signed.keyId))) {
    const key = keys.get(keyId);

    if (key !== undefined) yield line({ type: 'key', jwk: key.publicJwk });
  }

  for (const checkpoint of checkpoints) yield line({ type: 'checkpoint', ...checkpoint });

  for (const record of purges) yield line({ type: 'purge', ...record });

  let next = from;

  while (next <= to) {
    const page = await db.chain(tenantId, { fromSequence: next, limit: PAGE });

    for (const link of page) {
      if (link.sequence > to) return;

      yield line(linkLine(link));
    }

    if (page.length < PAGE) return;

    next = page.at(-1)!.sequence + 1;
  }
}

async function rangeOf(
  db: DatabaseAdapter<unknown>,
  options: ExportBundleOptions,
): Promise<[number, number]> {
  if (options.eventId !== undefined) {
    if (options.from !== undefined || options.to !== undefined) {
      throw new AuditValidationError('exportBundle: pass eventId, or from and to, not both');
    }

    const entry = await db.getById(options.tenantId, options.eventId);

    if (entry?.seal == null) {
      throw new AuditError(
        `Entry ${options.eventId} is not sealed yet, or not in ${options.tenantId}`,
      );
    }

    return [entry.seal.sequence, entry.seal.sequence];
  }

  const head = await db.head(options.tenantId);

  return [options.from ?? 1, Math.min(options.to ?? head?.sequence ?? 0, head?.sequence ?? 0)];
}

function linkLine(link: ChainLink): BundleLine {
  const result: Extract<BundleLine, { type: 'link' }> = {
    type: 'link',
    sequence: link.sequence,
    eventId: link.eventId,
    prevHash: link.prevHash,
    hash: link.hash,
    sealedAt: link.sealedAt,
    entry: null,
  };

  if (link.entry === null) return result;

  return {
    ...result,
    entry: {
      recordedAt: link.entry.recordedAt,
      bodyHash: link.entry.bodyHash,
      body: toBase64Url(link.entry.body),
    },
  };
}

function line(value: BundleLine): string {
  return `${JSON.stringify(value)}\n`;
}
