import { describe, expect, it } from 'vitest';
import { createInstance } from '../auditeur.ts';
import { canonicalize } from '../canonicalize.ts';
import { generateKek, importKek } from '../crypto.ts';
import { utf8 } from '../encoding.ts';
import { defineEvent } from '../events/index.ts';
import { memoryKeyStore } from '../memory/key-store.ts';
import { sealHash, sha256Hex } from '../seal-hash.ts';
import { ulid } from '../ulid.ts';
import type { DatabaseAdapter, IndexColumns, KeyStore, NewEntry } from '../adapter.ts';

/** The version of the suite. An adapter states which version it passes. */
export const CONFORMANCE_VERSION = 1;

export interface ConformanceHarness<Tx> {
  adapter: DatabaseAdapter<Tx>;
  /** Runs `fn` in one of the adapter's transactions: commit on resolve, roll back on throw. */
  transaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T>;
  /** Called after each test. */
  close?(): Promise<void>;
}

export type HarnessFactory<Tx> = () => ConformanceHarness<Tx> | Promise<ConformanceHarness<Tx>>;

const Probe = defineEvent('conformance.probe_denied', { standalone: true });

interface RowOptions {
  tenantId?: string;
  id?: string;
  idempotencyKey?: string | null;
  bodyText?: string;
}

async function row(options: RowOptions = {}): Promise<NewEntry> {
  const tenantId = options.tenantId ?? 'tenant_conformance';
  const id = options.id ?? ulid();
  const bodyText =
    options.bodyText ??
    canonicalize({ format: 1, id, tenantId, action: 'conformance.row_written' });
  const index: IndexColumns = {
    action: 'conformance.row_written',
    actorType: 'system',
    actorId: null,
    affectedUserId: null,
    targetType: null,
    targetId: null,
    outcome: 'allowed',
    changedFields: [],
    requestId: null,
    country: null,
    occurredAt: null,
    idempotencyKey: options.idempotencyKey ?? null,
  };

  return {
    tenantId,
    id,
    format: 1,
    body: utf8(bodyText),
    bodyHash: await sha256Hex(bodyText),
    index,
    subjects: [],
  };
}

class Rollback extends Error {}

async function rolledBack<Tx>(
  harness: ConformanceHarness<Tx>,
  fn: (tx: Tx) => Promise<unknown>,
): Promise<void> {
  await expect(
    harness.transaction(async (tx) => {
      await fn(tx);
      throw new Rollback('roll back');
    }),
  ).rejects.toBeInstanceOf(Rollback);
}

/**
 * Registers the adapter conformance suite with Vitest. Every adapter must pass it; an adapter
 * that cannot keep a guarantee must say so in its capabilities, not fake it.
 */
export function describeAdapterConformance<Tx>(name: string, factory: HarnessFactory<Tx>): void {
  async function withHarness(
    fn: (harness: ConformanceHarness<Tx>) => Promise<void>,
  ): Promise<void> {
    const harness = await factory();

    try {
      await fn(harness);
    } finally {
      await harness.close?.();
    }
  }

  describe(`${name}: adapter conformance v${CONFORMANCE_VERSION}`, () => {
    it('keeps nothing when the transaction rolls back', () =>
      withHarness(async (h) => {
        const entry = await row();

        await rolledBack(h, (tx) => h.adapter.insert(tx, [entry]));

        expect(await h.adapter.getById(entry.tenantId, entry.id)).toBeNull();
      }));

    it('keeps the row, byte for byte, when the transaction commits', () =>
      withHarness(async (h) => {
        // Not canonical on purpose: the adapter must not reorder or rewrite anything.
        const entry = await row({ bodyText: '{"z": 1,  "a": "Zoë ✓ 😂", "n": 1.50}' });

        await h.transaction((tx) => h.adapter.insert(tx, [entry]));

        const stored = await h.adapter.getById(entry.tenantId, entry.id);

        expect(stored).not.toBeNull();
        expect([...stored!.body]).toEqual([...entry.body]);
        expect(stored!.bodyHash).toBe(entry.bodyHash);
        expect(stored!.index).toEqual(entry.index);
        expect(stored!.seal).toBeNull();
      }));

    it('assigns recordedAt from the database clock, in milliseconds', () =>
      withHarness(async (h) => {
        const first = await row();
        const second = await row();

        await h.adapter.insert(null, [first]);
        await h.adapter.insert(null, [second]);

        const a = (await h.adapter.getById(first.tenantId, first.id))!.recordedAt;
        const b = (await h.adapter.getById(second.tenantId, second.id))!.recordedAt;

        expect(a).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
        expect(b >= a).toBe(true);
      }));

    it('inserts several rows all or none', () =>
      withHarness(async (h) => {
        const good = await row();
        const clash = await row({ id: good.id });

        await expect(h.adapter.insert(null, [good, clash])).rejects.toThrow();
        expect(await h.adapter.getById(good.tenantId, good.id)).toBeNull();

        await h
          .transaction(async (tx) => {
            await expect(h.adapter.insert(tx, [good, clash])).rejects.toThrow();
          })
          .catch(() => undefined);

        expect(await h.adapter.getById(good.tenantId, good.id)).toBeNull();
      }));

    it('returns the original row for a repeated idempotency key, without aborting the caller', () =>
      withHarness(async (h) => {
        const first = await row({ idempotencyKey: 'pay_1' });
        const repeat = await row({ idempotencyKey: 'pay_1' });
        const after = await row();

        await h.transaction((tx) => h.adapter.insert(tx, [first]));

        const results = await h.transaction(async (tx) => {
          const [result] = await h.adapter.insert(tx, [repeat]);

          // The caller's transaction must still work after the repeat.
          await h.adapter.insert(tx, [after]);

          return result;
        });

        expect(results!.inserted).toBe(false);
        expect(results!.entry.id).toBe(first.id);
        expect(await h.adapter.getById(repeat.tenantId, repeat.id)).toBeNull();
        expect(await h.adapter.getById(after.tenantId, after.id)).not.toBeNull();
      }));

    it('keeps one row when two transactions use the same idempotency key at once', () =>
      withHarness(async (h) => {
        const rows = await Promise.all([
          row({ idempotencyKey: 'once' }),
          row({ idempotencyKey: 'once' }),
        ]);
        let release!: () => void;
        const firstInserted = new Promise<void>((resolve) => {
          release = resolve;
        });

        const results = await Promise.all([
          h.transaction(async (tx) => {
            const [result] = await h.adapter.insert(tx, [rows[0]!]);

            release();
            await new Promise((resolve) => setTimeout(resolve, 20));

            return result!;
          }),
          firstInserted.then(() =>
            h.transaction(async (tx) => (await h.adapter.insert(tx, [rows[1]!]))[0]!),
          ),
        ]);

        expect(results.map((result) => result.inserted).sort()).toEqual([false, true]);
        expect(results[0]!.entry.id).toBe(results[1]!.entry.id);

        const all = await h.adapter.scan(rows[0]!.tenantId, { limit: 10 });

        expect(all.filter((entry) => entry.index.idempotencyKey === 'once')).toHaveLength(1);
      }));

    it('keeps idempotency keys per tenant', () =>
      withHarness(async (h) => {
        const mine = await row({ tenantId: 'tenant_a', idempotencyKey: 'shared' });
        const theirs = await row({ tenantId: 'tenant_b', idempotencyKey: 'shared' });

        await h.adapter.insert(null, [mine]);

        const [result] = await h.adapter.insert(null, [theirs]);

        expect(result!.inserted).toBe(true);
        expect(result!.entry.tenantId).toBe('tenant_b');
        expect(result!.entry.id).toBe(theirs.id);
      }));

    it('keeps one hash chain per tenant', () =>
      withHarness(async (h) => {
        const rows = await Promise.all([
          row({ tenantId: 'tenant_a' }),
          row({ tenantId: 'tenant_b' }),
          row({ tenantId: 'tenant_a' }),
        ]);

        for (const entry of rows) await h.adapter.insert(null, [entry]);

        await h.adapter.seal('tenant_a', { limit: 10 });
        await h.adapter.seal('tenant_b', { limit: 10 });

        const a = await h.adapter.scan('tenant_a', { limit: 10 });
        const b = await h.adapter.scan('tenant_b', { limit: 10 });

        expect(a.map((entry) => entry.seal?.sequence)).toEqual([1, 2]);
        expect(a[0]!.seal!.prevHash).toBeNull();
        expect(a[1]!.seal!.prevHash).toBe(a[0]!.seal!.hash);
        expect(b.map((entry) => entry.seal?.sequence)).toEqual([1]);
        expect(b[0]!.seal!.prevHash).toBeNull();
      }));

    it('keeps tenants apart', () =>
      withHarness(async (h) => {
        const mine = await row({ tenantId: 'tenant_a' });
        const theirs = await row({ tenantId: 'tenant_b' });

        await h.adapter.insert(null, [mine, theirs]);

        expect(await h.adapter.getById('tenant_b', mine.id)).toBeNull();
        expect((await h.adapter.scan('tenant_a', { limit: 10 })).map((entry) => entry.id)).toEqual([
          mine.id,
        ]);
      }));

    it('scans in (recordedAt, id) order, page by page', () =>
      withHarness(async (h) => {
        const rows = await Promise.all([row(), row(), row()]);

        for (const entry of rows) await h.adapter.insert(null, [entry]);

        const firstPage = await h.adapter.scan(rows[0]!.tenantId, { limit: 2 });
        const secondPage = await h.adapter.scan(rows[0]!.tenantId, {
          afterId: firstPage[1]!.id,
          limit: 2,
        });

        expect([...firstPage, ...secondPage].map((entry) => entry.id)).toEqual(
          rows.map((entry) => entry.id),
        );
      }));

    it('seals entries into a hash chain with no gaps', () =>
      withHarness(async (h) => {
        const rows = await Promise.all([row(), row(), row()]);

        for (const entry of rows) await h.adapter.insert(null, [entry]);

        await h.adapter.seal(rows[0]!.tenantId, { limit: 2 });

        const result = await h.adapter.seal(rows[0]!.tenantId, { limit: 10 });
        const sealed = await h.adapter.scan(rows[0]!.tenantId, { limit: 10 });
        let prevHash: string | null = null;

        expect(result.lastSequence).toBe(3);

        for (const [index, entry] of sealed.entries()) {
          const expected = await sealHash({
            tenantId: entry.tenantId,
            sequence: index + 1,
            eventId: entry.id,
            recordedAt: entry.recordedAt,
            bodyHash: entry.bodyHash,
            prevHash,
          });

          expect(entry.seal).toMatchObject({ sequence: index + 1, prevHash, hash: expected });
          prevHash = expected;
        }
      }));

    it('commits a denial even when the surrounding transaction rolls back', () =>
      withHarness(async (h) => {
        const kek = await importKek(generateKek());
        const keys: KeyStore<Tx> =
          h.adapter.keyStore?.(kek) ?? (memoryKeyStore(kek) as KeyStore<Tx>);
        const audit = createInstance({ database: h.adapter, events: [Probe], keys }, true);
        const context = {
          tenantId: 'tenant_denials',
          actor: { type: 'system' as const, name: 'conformance' },
        };

        await rolledBack(h, () =>
          audit.context.run(context, () => Probe.deny({ reason: 'not allowed' })),
        );

        const stored = await h.adapter.scan('tenant_denials', { limit: 10 });

        expect(stored).toHaveLength(1);
        expect(stored[0]!.index.outcome).toBe('denied');
      }));
  });
}
