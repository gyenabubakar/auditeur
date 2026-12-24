import { describe, expect, it } from 'vitest';
import { createInstance } from '~/auditeur.ts';
import { generateKek, importKek } from '~/crypto.ts';
import { AuditAdapterError } from '~/errors.ts';
import { defineEvent } from '~/events/index.ts';
import { memoryKeyStore } from '~/memory/key-store.ts';
import { sealHash } from '~/seal-hash.ts';
import type { DatabaseAdapter, KeySet, KeyStore, Tamper } from '~/adapter.ts';
import { describeDelivery } from './delivery.ts';
import { describeIntegrity } from './integrity.ts';
import { describeLifecycle } from './lifecycle.ts';
import { describeQueries } from './queries.ts';
import { describeRewrap } from './rewrap.ts';
import { row } from './rows.ts';

/** The version of the suite. An adapter states which version it passes. */
export const CONFORMANCE_VERSION = 8;

export interface ConformanceHarness<Tx> {
  adapter: DatabaseAdapter<Tx>;
  /** Runs `fn` in one of the adapter's transactions: commit on resolve, roll back on throw. */
  transaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T>;
  /** Changes stored data behind the adapter's back, for the tamper tests. */
  tamper: Tamper;
  /** Called after each test. */
  close?(): Promise<void>;
}

export type HarnessFactory<Tx> = () => ConformanceHarness<Tx> | Promise<ConformanceHarness<Tx>>;

const Probe = defineEvent('conformance.probe_denied', { standalone: true });

async function keyStoreOf<Tx>(adapter: DatabaseAdapter<Tx>): Promise<KeyStore<Tx>> {
  const kek = await importKek(generateKek());

  return adapter.keyStore?.(kek) ?? (memoryKeyStore(kek) as KeyStore<Tx>);
}

/** Every entry of the tenant, sealed, with dense sequences and linked hashes. */
async function expectValidChain<Tx>(adapter: DatabaseAdapter<Tx>, tenantId: string): Promise<void> {
  const entries = await adapter.scan(tenantId, { limit: 10_000 });
  const bySequence = [...entries].sort((a, b) => a.seal!.sequence - b.seal!.sequence);
  let prevHash: string | null = null;

  for (const [index, entry] of bySequence.entries()) {
    const expected = await sealHash({
      tenantId,
      sequence: index + 1,
      eventId: entry.id,
      recordedAt: entry.recordedAt,
      bodyHash: entry.bodyHash,
      prevHash,
    });

    expect(entry.seal).toMatchObject({ sequence: index + 1, prevHash, hash: expected });
    prevHash = expected;
  }
}

const SUBJECT_ONLY = { tenant: [], entry: false } as const;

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
    it('keeps nothing when the transaction rolls back: no entry, no pending entry, no key', () =>
      withHarness(async (h) => {
        const entry = await row();
        const keys = await keyStoreOf(h.adapter);
        let kid = '';

        await rolledBack(h, async (tx) => {
          const created = await keys.keysFor(tx, entry.tenantId, {
            ...SUBJECT_ONLY,
            subjects: ['usr_rolled_back'],
          });

          kid = created.subjects.get('usr_rolled_back')!.kid;
          await h.adapter.insert(tx, [entry]);
        });

        expect(await h.adapter.getById(entry.tenantId, entry.id)).toBeNull();
        expect((await h.adapter.health()).pending).toBe(0);
        expect(await h.adapter.pendingTenants({ limit: 10 })).toEqual([]);
        expect(await keys.getKey(entry.tenantId, kid)).toBeNull();

        const again = await keys.keysFor(null, entry.tenantId, {
          ...SUBJECT_ONLY,
          subjects: ['usr_rolled_back'],
        });

        expect(again.subjects.get('usr_rolled_back')!.kid).not.toBe(kid);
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

        expect(await h.adapter.seal(rows[0]!.tenantId, { limit: 2 })).toEqual({
          sealed: 2,
          lastSequence: 2,
        });
        expect(await h.adapter.seal(rows[0]!.tenantId, { limit: 10 })).toEqual({
          sealed: 1,
          lastSequence: 3,
        });
        expect(await h.adapter.seal(rows[0]!.tenantId, { limit: 10 })).toEqual({
          sealed: 0,
          lastSequence: 3,
        });
        await expectValidChain(h.adapter, rows[0]!.tenantId);
      }));

    it('reports nothing sealed for a tenant with no entries', () =>
      withHarness(async (h) => {
        expect(await h.adapter.seal('tenant_empty', { limit: 10 })).toEqual({
          sealed: 0,
          lastSequence: null,
        });
      }));

    it('lists tenants with unsealed entries, and reports them in health', () =>
      withHarness(async (h) => {
        const first = await row({ tenantId: 'tenant_a' });
        const second = await row({ tenantId: 'tenant_b' });

        expect(await h.adapter.health()).toEqual({
          pending: 0,
          oldestPendingMs: null,
          problems: [],
        });

        await h.adapter.insert(null, [first]);
        await h.adapter.insert(null, [second]);

        const health = await h.adapter.health();

        expect(health.pending).toBe(2);
        expect(health.oldestPendingMs).toBeGreaterThanOrEqual(0);
        expect(await h.adapter.pendingTenants({ limit: 10 })).toEqual(['tenant_a', 'tenant_b']);
        expect(await h.adapter.pendingTenants({ limit: 1 })).toEqual(['tenant_a']);

        await h.adapter.seal('tenant_a', { limit: 10 });

        expect(await h.adapter.pendingTenants({ limit: 10 })).toEqual(['tenant_b']);
        expect((await h.adapter.health()).pending).toBe(1);
      }));

    it('gives dense sequences and a linked chain to entries from 8 concurrent writers', () =>
      withHarness(async (h) => {
        const tenantId = 'tenant_concurrent';

        await Promise.all(
          Array.from({ length: 8 }, () =>
            h.transaction(async (tx) => {
              for (let i = 0; i < 5; i++) await h.adapter.insert(tx, [await row({ tenantId })]);
            }),
          ),
        );

        await h.adapter.seal(tenantId, { limit: 17 });
        await h.adapter.seal(tenantId, { limit: 100 });

        expect(await h.adapter.scan(tenantId, { limit: 100 })).toHaveLength(40);
        await expectValidChain(h.adapter, tenantId);
      }));

    it('never forks the chain or seals an entry twice when two sealers run at once', () =>
      withHarness(async (h) => {
        const tenantId = 'tenant_two_sealers';

        for (let i = 0; i < 20; i++) await h.adapter.insert(null, [await row({ tenantId })]);

        const results = await Promise.all([
          h.adapter.seal(tenantId, { limit: 100 }),
          h.adapter.seal(tenantId, { limit: 100 }),
        ]);

        // A sealer that finds the tenant busy skips it; run again to finish what is left.
        await h.adapter.seal(tenantId, { limit: 100 });

        expect(results[0].sealed + results[1].sealed).toBeLessThanOrEqual(20);
        expect((await h.adapter.health()).pending).toBe(0);
        await expectValidChain(h.adapter, tenantId);
      }));

    it('seals inline before the transaction commits, if it can', () =>
      withHarness(async (h) => {
        if (h.adapter.capabilities.sealing === 'deferred') return;

        const tenantId = 'tenant_inline';

        await h.adapter.insert(null, [await row({ tenantId })]);

        await Promise.all(
          Array.from({ length: 8 }, () =>
            h.transaction(async (tx) => {
              await h.adapter.insert(tx, [await row({ tenantId }), await row({ tenantId })], {
                seal: true,
              });
            }),
          ),
        );

        // The entry written without inline sealing waits for the sealer.
        expect((await h.adapter.health()).pending).toBe(1);

        await h.adapter.seal(tenantId, { limit: 100 });

        expect(await h.adapter.scan(tenantId, { limit: 100 })).toHaveLength(17);
        await expectValidChain(h.adapter, tenantId);
      }));

    it('returns the seals of entries sealed inline, and holds the heads until commit', () =>
      withHarness(async (h) => {
        if (h.adapter.capabilities.sealing === 'deferred') return;

        const first = [await row({ tenantId: 'tenant_x' }), await row({ tenantId: 'tenant_y' })];
        const rows = [await row({ tenantId: 'tenant_x' }), await row({ tenantId: 'tenant_y' })];

        await h.adapter.insert(null, first, { seal: true });
        await h.transaction(async (tx) => {
          const results = await h.adapter.insert(tx, rows, { seal: true });

          expect(results.map((result) => result.entry.seal?.sequence)).toEqual([2, 2]);

          // The writer holds both heads until it commits: a sealer skips those tenants. A database
          // with one writer has no second transaction to seal in.
          if (h.adapter.capabilities.singleWriter !== true) {
            expect(await h.adapter.seal('tenant_y', { limit: 10 })).toMatchObject({ sealed: 0 });
          }
        });

        const stored = await h.adapter.getById('tenant_y', rows[1]!.id);

        expect(stored!.seal).toMatchObject({ sequence: 2 });
        await expectValidChain(h.adapter, 'tenant_x');
        await expectValidChain(h.adapter, 'tenant_y');
      }));

    it('undoes inline seals when the transaction rolls back', () =>
      withHarness(async (h) => {
        if (h.adapter.capabilities.sealing === 'deferred') return;

        const tenantId = 'tenant_inline_rollback';

        await rolledBack(h, async (tx) =>
          h.adapter.insert(tx, [await row({ tenantId })], { seal: true }),
        );
        await h.transaction(async (tx) =>
          h.adapter.insert(tx, [await row({ tenantId })], { seal: true }),
        );

        await expectValidChain(h.adapter, tenantId);
        expect(await h.adapter.scan(tenantId, { limit: 10 })).toHaveLength(1);
      }));

    it('keeps one key per subject and a new key per entry, until a key is destroyed', () =>
      withHarness(async (h) => {
        const keys = await keyStoreOf(h.adapter);
        const request = { subjects: ['usr_1', 'usr_2'], tenant: ['index'], entry: true } as const;
        const first = await keys.keysFor(null, 'tenant_keys', request);
        const second = await h.transaction((tx) => keys.keysFor(tx, 'tenant_keys', request));
        function kids(set: KeySet): string[] {
          return [
            set.subjects.get('usr_1')!.kid,
            set.subjects.get('usr_2')!.kid,
            set.tenant.get('index')!.kid,
          ];
        }

        expect(kids(second)).toEqual(kids(first));
        expect(new Set(kids(first)).size).toBe(3);
        expect(second.entry!.kid).not.toBe(first.entry!.kid);
        expect(await keys.getKey('tenant_keys', first.entry!.kid)).not.toBeNull();
        expect(await keys.getKey('tenant_other', first.entry!.kid)).toBeNull();

        await keys.destroy('tenant_keys', [first.subjects.get('usr_1')!.kid]);

        expect(await keys.getKey('tenant_keys', first.subjects.get('usr_1')!.kid)).toBeNull();

        const third = await keys.keysFor(null, 'tenant_keys', request);

        expect(third.subjects.get('usr_1')!.kid).not.toBe(first.subjects.get('usr_1')!.kid);
        expect(third.subjects.get('usr_2')!.kid).toBe(first.subjects.get('usr_2')!.kid);
      }));

    it('gives the same new key to two transactions that create it at once', () =>
      withHarness(async (h) => {
        const keys = await keyStoreOf(h.adapter);
        const request = { ...SUBJECT_ONLY, subjects: ['usr_race'] };
        const results = await Promise.all(
          Array.from({ length: 4 }, () =>
            h.transaction((tx) => keys.keysFor(tx, 'tenant_race', request)),
          ),
        );

        expect(new Set(results.map((set) => set.subjects.get('usr_race')!.kid)).size).toBe(1);
      }));

    it('commits a denial even when the surrounding transaction rolls back', () =>
      withHarness(async (h) => {
        const keys = await keyStoreOf(h.adapter);
        const audit = createInstance({ database: h.adapter, events: { Probe }, keys }, true);
        const context = {
          tenantId: 'tenant_denials',
          actor: { type: 'system' as const, name: 'conformance' },
        };

        function deny() {
          return audit.context.run(context, () => audit.deny.Probe({ reason: 'not allowed' }));
        }

        if (h.adapter.capabilities.singleWriter === true) {
          // It cannot commit apart from the open transaction, so it must say so, and work after.
          await rolledBack(h, () => expect(deny()).rejects.toBeInstanceOf(AuditAdapterError));
          await deny();
        } else {
          await rolledBack(h, deny);
        }

        const stored = await h.adapter.scan('tenant_denials', { limit: 10 });

        expect(stored).toHaveLength(1);
        expect(stored[0]!.index.outcome).toBe('denied');
      }));

    describeIntegrity(withHarness);
    describeQueries(withHarness, (adapter) => keyStoreOf(adapter) as Promise<KeyStore<unknown>>);
    describeLifecycle(withHarness, (adapter) => keyStoreOf(adapter) as Promise<KeyStore<unknown>>);
    describeDelivery(withHarness, (adapter) => keyStoreOf(adapter) as Promise<KeyStore<unknown>>);
    describeRewrap(withHarness);
  });
}
