import { expect, it } from 'vitest';
import { createInstance } from '~/auditeur.ts';
import { normalizeFilter } from '~/query/filter.ts';
import { prepareRead, readPage } from '~/query/read.ts';
import type { KeyStore } from '~/adapter.ts';
import type { ReadDeps } from '~/query/read.ts';
import type { AuditEntryView } from '~/query/view.ts';
import {
  FIXTURE_EVENTS,
  FIXTURE_SIZE,
  FIXTURE_TENANT,
  OTHER_TENANT,
  QUESTIONS,
  writeFixture,
} from './fixture.ts';
import type { ConformanceHarness } from './conformance.ts';

type WithHarness<Tx> = (fn: (harness: ConformanceHarness<Tx>) => Promise<void>) => Promise<void>;

interface Fixture {
  deps: ReadDeps;
  /** Every match, read in pages of 4 so cursors are crossed too. */
  readAll(filter: string, options?: ReadAllOptions): Promise<AuditEntryView[]>;
}

interface ReadAllOptions {
  tenantId?: string;
  order?: 'newest' | 'sequence';
}

async function fixture<Tx>(
  h: ConformanceHarness<Tx>,
  keyStore: () => Promise<KeyStore<unknown>>,
): Promise<Fixture> {
  const keys = await keyStore();
  const audit = createInstance({ database: h.adapter, events: FIXTURE_EVENTS, keys }, true);

  await writeFixture(audit as never);

  const deps: ReadDeps = {
    db: h.adapter as ReadDeps['db'],
    keyStore: async () => keys,
    events: new Map(FIXTURE_EVENTS.map((event) => [event.action, event])),
    authorize: undefined,
    defaultTenant: undefined,
  };

  return {
    deps,
    async readAll(filter, options = {}) {
      const read = await prepareRead(
        deps,
        { tenantId: options.tenantId ?? FIXTURE_TENANT, filter, reader: undefined },
        'query',
      );
      const all: AuditEntryView[] = [];
      let cursor: string | null = null;

      do {
        const page = await readPage(deps, read, {
          limit: 4,
          cursor,
          order: options.order ?? 'newest',
        });

        all.push(...page.entries);
        cursor = page.nextCursor;
      } while (cursor !== null);

      return all;
    },
  };
}

/** The query part of conformance v4: every fixture question, answered the same everywhere. */
export function describeQueries<Tx>(
  withHarness: WithHarness<Tx>,
  keyStoreOf: (adapter: ConformanceHarness<Tx>['adapter']) => Promise<KeyStore<unknown>>,
): void {
  it('answers every fixture question with the same count, across pages', () =>
    withHarness(async (h) => {
      const f = await fixture(h, () => keyStoreOf(h.adapter));
      const answers: Record<string, number> = {};
      const expected: Record<string, number> = {};

      for (const question of QUESTIONS) {
        answers[question.question] = (await f.readAll(question.filter)).length;
        expected[question.question] = question.count;
      }

      expect(answers).toEqual(expected);
      expect(await f.readAll('')).toHaveLength(FIXTURE_SIZE);
    }));

  it('counts what query returns, lists recent actions, and knows when logging started', () =>
    withHarness(async (h) => {
      const before = new Date(Date.now() - 60_000).toISOString();

      await fixture(h, () => keyStoreOf(h.adapter));

      // Questions that name a person by email need the directory first: count takes ids.
      for (const question of QUESTIONS.filter((q) => !q.filter.includes('@'))) {
        expect([
          question.question,
          await h.adapter.count(FIXTURE_TENANT, normalizeFilter(question.filter)),
        ]).toEqual([question.question, question.count]);
      }

      expect((await h.adapter.actionsSince(before)).sort()).toEqual(
        [...new Set(FIXTURE_EVENTS.map((event) => event.action))].sort(),
      );
      expect(await h.adapter.actionsSince('2999-01-01T00:00:00.000Z')).toEqual([]);

      const started = await h.adapter.loggingStartedAt();

      expect(started).not.toBeNull();
      expect(started! <= new Date().toISOString()).toBe(true);
    }));

  it('orders newest first by when it happened, and keeps tenants apart', () =>
    withHarness(async (h) => {
      const f = await fixture(h, () => keyStoreOf(h.adapter));
      const times = (await f.readAll('')).map((entry) => entry.occurredAt);

      expect(times).toEqual([...times].sort().reverse());
      expect(times[0]).toBe('2026-04-15T09:00:00.000Z');
      expect(await f.readAll('action:member.*', { tenantId: OTHER_TENANT })).toHaveLength(1);
    }));

  it('walks sealed entries in sequence order, and filters on sealed', () =>
    withHarness(async (h) => {
      const f = await fixture(h, () => keyStoreOf(h.adapter));

      expect(await f.readAll('sealed:true')).toHaveLength(0);

      await h.adapter.seal(FIXTURE_TENANT, { limit: 1000 });

      const walk = await f.readAll('', { order: 'sequence' });

      expect(walk.map((entry) => entry.seal?.sequence)).toEqual(
        Array.from({ length: FIXTURE_SIZE }, (_, index) => index + 1),
      );
      expect(await f.readAll('sealed:false')).toHaveLength(0);
    }));

  it('matches nothing for an empty list, as for an email nobody has', () =>
    withHarness(async (h) => {
      await fixture(h, () => keyStoreOf(h.adapter));

      const none = await h.adapter.query(FIXTURE_TENANT, {
        filter: { actor: [] },
        order: 'newest',
        limit: 100,
        after: null,
      });

      expect(none).toEqual([]);
    }));
}
