import { describe, expect, it } from 'vitest';
import { MemberRoleUpdated } from '~/_test/events.ts';
import { FIXTURE_EVENTS, FIXTURE_TENANT, writeFixture } from '~/adapter-tests/fixture.ts';
import { createInstance } from '~/auditeur.ts';
import { diff } from '~/diff.ts';
import { memoryAdapter } from '~/memory/adapter.ts';
import { TEST_KEK } from '~/testing/index.ts';
import { generateSigningKey, importSigningKey } from './signing.ts';
import type { Anchor } from './anchor.ts';

const PRIVATE_KEY = await generateSigningKey();

async function fixtureInstance(extra: Record<string, unknown> = {}) {
  const database = memoryAdapter();
  const audit = createInstance(
    {
      database,
      events: FIXTURE_EVENTS,
      keys: { kek: TEST_KEK },
      signing: { current: { keyId: 'k', privateKey: PRIVATE_KEY } },
      checkpoints: { every: 1 },
      retention: { tiers: { standard: '90d', critical: '100y' }, default: 'standard' },
      ...extra,
    },
    true,
  );

  await writeFixture(audit);
  await audit.seal();

  return { database, audit };
}

describe('verify() while the database changes', () => {
  it('does not report a missing entry when a purge commits during the walk', async () => {
    const { database, audit } = await fixtureInstance();
    const chain = database.chain.bind(database);
    let purged = false;

    database.chain = async (...args: Parameters<typeof chain>) => {
      if (!purged) {
        purged = true;
        await audit.context.run(
          { tenantId: FIXTURE_TENANT, actor: { type: 'system', name: 'privacy' } },
          () => audit.purge(),
        );
      }

      return chain(...args);
    };

    const report = await audit.verify({ tenantId: FIXTURE_TENANT });

    expect(report.problems).toEqual([]);
    expect(report.purged).toBeGreaterThan(0);
  });

  it('still reports an entry that is missing without a purge record', async () => {
    const { database, audit } = await fixtureInstance();
    const chain = database.chain.bind(database);

    database.chain = async (...args: Parameters<typeof chain>) => {
      const links = await chain(...args);

      return links.map((link, index) => (index === 0 ? { ...link, entry: null } : link));
    };

    const report = await audit.verify({ tenantId: FIXTURE_TENANT });

    expect(report.problems.map((problem) => problem.kind)).toContain('event_missing');
  });

  it('does not report truncation when a checkpoint is signed after the checkpoints were read', async () => {
    const database = memoryAdapter();
    const audit = createInstance(
      {
        database,
        events: FIXTURE_EVENTS,
        keys: { kek: TEST_KEK },
        signing: { current: { keyId: 'k', privateKey: PRIVATE_KEY } },
        checkpoints: { every: 5 },
      },
      true,
    );

    await writeFixture(audit);
    await audit.seal({ limit: 8 });

    const checkpoints = database.checkpoints.bind(database);
    let sealed = false;

    database.checkpoints = async (...args: Parameters<typeof checkpoints>) => {
      const found = await checkpoints(...args);

      if (!sealed) {
        sealed = true;
        await audit.seal();
      }

      return found;
    };

    expect((await audit.verify({ tenantId: FIXTURE_TENANT })).problems).toEqual([]);
  });

  it('reports an anchor that cannot be read, and goes on', async () => {
    const down: Anchor = {
      name: 'down',
      publish: async () => null,
      fetch: async () => {
        throw new Error('connection refused');
      },
    };

    const { audit } = await fixtureInstance({ anchors: [down] });
    const report = await audit.verify({ tenantId: FIXTURE_TENANT, anchors: true });

    expect(report.notes).toEqual([
      'Anchor down could not be read (connection refused), so it was not checked.',
    ]);
  });
});

describe('verify() and the checkpoint policy', () => {
  async function pair(verifierOptions: Record<string, unknown>) {
    let now = new Date('2026-03-01T00:00:00.000Z');
    const database = memoryAdapter({ clock: () => now });
    const slow = { every: 10_000, maxAgeMs: 60 * 60_000 };

    const sealer = createInstance(
      {
        database,
        events: { MemberRoleUpdated },
        keys: { kek: TEST_KEK },
        signing: { current: { keyId: 'k', privateKey: PRIVATE_KEY } },
        checkpoints: slow,
      },
      true,
    );
    const publicKey = (await importSigningKey('k', PRIVATE_KEY)).publicJwk.x;
    const verifier = createInstance(
      {
        database,
        events: { MemberRoleUpdated },
        keys: { kek: TEST_KEK },
        signing: { publicKeys: { k: publicKey } },
        ...verifierOptions,
      },
      true,
    );

    await sealer.context.run({ tenantId: 't', actor: { type: 'system', name: 'x' } }, () =>
      database.transaction((tx) =>
        sealer.log.MemberRoleUpdated({
          tx,
          target: { id: 'm', name: 'A' },
          affectedUser: { id: 'u', email: 'a@e.com', name: 'A' },
          changes: diff({ role: 'viewer' as const }, { role: 'admin' as const }),
        }),
      ),
    );
    await sealer.seal();
    now = new Date(now.getTime() + 30 * 60_000);
    await sealer.seal();

    return verifier;
  }

  it('does not report a healthy chain when the verifier does not know the sealer policy', async () => {
    const report = await (await pair({})).verify({ tenantId: 't' });

    expect(report.problems).toEqual([]);
    expect(report.notes).toEqual([expect.stringContaining('checkpoint policy was not given')]);
  });

  it('judges lateness by the policy it is given', async () => {
    const matching = await pair({ checkpoints: { every: 10_000, maxAgeMs: 60 * 60_000 } });

    expect((await matching.verify({ tenantId: 't' })).problems).toEqual([]);

    const stricter = await pair({ checkpoints: { every: 1, maxAgeMs: 60_000 } });

    expect((await stricter.verify({ tenantId: 't' })).problems).toEqual([
      { kind: 'checkpoint_overdue', fromSequence: 1 },
    ]);
  });
});
