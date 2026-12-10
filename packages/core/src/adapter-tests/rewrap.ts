import { expect, it } from 'vitest';
import { createInstance } from '~/auditeur.ts';
import { generateKek, importKek } from '~/crypto.ts';
import { AuditConfigError } from '~/errors.ts';
import type { KeyStore } from '~/adapter.ts';
import type { Auditeur } from '~/auditeur-types.ts';
import type { AuditEntryView } from '~/query/view.ts';
import { FIXTURE_EVENTS, FIXTURE_TENANT, writeFixture } from './fixture.ts';
import type { ConformanceHarness } from './conformance.ts';

type WithHarness<Tx> = (fn: (harness: ConformanceHarness<Tx>) => Promise<void>) => Promise<void>;

const OPERATOR = { tenantId: FIXTURE_TENANT, actor: { type: 'system' as const, name: 'keys' } };
const REWRAPPED = 'audit_log.keys_rewrapped';

function instance<Tx>(h: ConformanceHarness<Tx>, keys: KeyStore<Tx>): Auditeur<unknown> {
  return createInstance(
    {
      database: h.adapter,
      events: FIXTURE_EVENTS,
      keys,
      authorize: () => ({ allow: true, sensitive: 'decrypt' }),
    },
    true,
  ) as unknown as Auditeur<unknown>;
}

async function everything(audit: Auditeur<unknown>, filter = ''): Promise<AuditEntryView[]> {
  const all: AuditEntryView[] = [];
  let cursor: string | null = null;

  do {
    const page = await audit.context.run(OPERATOR, () =>
      audit.query({ filter, limit: 100, cursor }),
    );

    all.push(...page.entries);
    cursor = page.nextCursor;
  } while (cursor !== null);

  return all.filter((entry) => entry.action !== 'audit_log.viewed' && entry.action !== REWRAPPED);
}

/** The key part of conformance v7: rewrapping every data key under a new KEK. */
export function describeRewrap<Tx>(withHarness: WithHarness<Tx>): void {
  it('rewraps every key under a new KEK, in batches, and logs it; erased stays erased', () =>
    withHarness(async (h) => {
      const keyStore = h.adapter.keyStore;

      if (keyStore === undefined) return;

      const old = await importKek(generateKek(), 'kek_old');
      const fresh = await importKek(generateKek(), 'kek_new');
      const before = instance(h, keyStore.call(h.adapter, old));

      await writeFixture(before as never);
      await before.context.run(OPERATOR, () => before.erase({ subjectId: 'usr_tom' }));

      const expected = await everything(before);
      const rotating = instance(h, keyStore.call(h.adapter, fresh, [old]));
      const report = await rotating.context.run(OPERATOR, () =>
        rotating.rewrapKeys({ batchSize: 3 }),
      );
      const total = report.tenants.find((tenant) => tenant.tenantId === FIXTURE_TENANT)!.count;

      expect(report.kekId).toBe('kek_new');
      expect(total).toBeGreaterThan(3);

      // The old KEK is gone: every entry reads the same with the new one alone.
      const after = instance(h, keyStore.call(h.adapter, fresh));

      expect(await everything(after)).toEqual(expected);
      expect(await everything(after, 'affected_user:tom@acme.test')).toHaveLength(0);

      const entries = await after.context.run(OPERATOR, () =>
        after.query({ filter: `action:${REWRAPPED}`, limit: 100 }),
      );

      // One entry per batch: more than one with three keys a batch.
      expect(entries.entries.length).toBeGreaterThan(1);
      expect(entries.entries[0]!.actor).toMatchObject({ name: 'keys' });
      expect(
        entries.entries.reduce(
          (sum, entry) => sum + ((entry.metadata as { count: number }).count ?? 0),
          0,
        ),
      ).toBe(total);

      // Run again: nothing is left to do.
      expect(await rotating.rewrapKeys()).toEqual({ kekId: 'kek_new', tenants: [] });
    }));

  it('refuses to rewrap, or write with, a key under a KEK it was not given', () =>
    withHarness(async (h) => {
      const keyStore = h.adapter.keyStore;

      if (keyStore === undefined) return;

      const old = await importKek(generateKek(), 'kek_old');
      const seen = keyStore.call(h.adapter, old);
      const before = instance(h, seen);

      await writeFixture(before as never);

      const other = await importKek(generateKek(), 'kek_other');
      const unseen = keyStore.call(h.adapter, other);
      const blind = instance(h, unseen);
      const wanted = { subjects: ['usr_tom'], tenant: [], entry: false } as const;

      await expect(blind.rewrapKeys()).rejects.toThrow(AuditConfigError);
      // Tom's key exists, under the old KEK: this instance cannot use it to write either.
      await expect(unseen.keysFor(null, FIXTURE_TENANT, wanted)).rejects.toThrow(AuditConfigError);
      expect((await seen.keysFor(null, FIXTURE_TENANT, wanted)).subjects.size).toBe(1);
    }));
}
