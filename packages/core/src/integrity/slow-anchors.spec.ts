import { describe, expect, it, vi } from 'vitest';
import { MemberRoleUpdated } from '~/_test/events.ts';
import { createInstance } from '~/auditeur.ts';
import { diff } from '~/diff.ts';
import { memoryAdapter } from '~/memory/adapter.ts';
import { TEST_KEK } from '~/testing/index.ts';
import { s3Anchor } from './anchors/s3.ts';
import { webhookAnchor } from './anchors/webhook.ts';
import { generateSigningKey } from './signing.ts';
import type { Anchor } from './anchor.ts';

const SIGNING = { current: { keyId: 'sig_1', privateKey: await generateSigningKey() } };
const HUNG: Anchor = { name: 'hung', publish: () => new Promise(() => {}) };

function setup() {
  const database = memoryAdapter();
  const audit = createInstance(
    {
      database,
      events: { MemberRoleUpdated },
      keys: { kek: TEST_KEK },
      signing: SIGNING,
      checkpoints: { every: 1 },
      anchors: [HUNG],
    },
    true,
  );

  function write(count: number) {
    return audit.context.run({ tenantId: 't1', actor: { type: 'system', name: 'x' } }, async () => {
      for (let index = 0; index < count; index++) {
        await database.transaction((tx) =>
          audit.log.MemberRoleUpdated({
            tx,
            target: { id: 'm', name: 'A' },
            affectedUser: { id: 'u', email: 'a@e.com', name: 'A' },
            changes: diff({ role: 'viewer' as const }, { role: 'admin' as const }),
          }),
        );
      }
    });
  }

  return { audit, database, write };
}

describe('a slow anchor', () => {
  it('does not stop the sealer from sealing and signing, and stop() returns', async () => {
    const t = setup();

    await t.write(1);

    const sealer = t.audit.startSealer({ intervalMs: 5, onError: () => {} });

    await vi.waitFor(async () => expect((await t.audit.health()).pending).toBe(0));
    await t.write(3);
    await vi.waitFor(async () => expect((await t.audit.health()).pending).toBe(0));
    await vi.waitFor(async () =>
      expect(await t.database.latestCheckpoint('t1')).toMatchObject({ sequence: 4 }),
    );
    await expect(sealer.stop()).resolves.toBeUndefined();
  });

  it('gives up on one send after the time limit, and reports it', async () => {
    const realSetTimeout = globalThis.setTimeout;
    const spy = vi
      .spyOn(globalThis, 'setTimeout')
      .mockImplementation(((...args: Parameters<typeof setTimeout>) =>
        realSetTimeout(args[0], args[1] === 30_000 ? 0 : args[1])) as typeof setTimeout);

    try {
      const t = setup();

      await t.write(1);

      expect(await t.audit.seal()).toMatchObject({
        sealed: 1,
        checkpoints: 1,
        anchored: 0,
        anchorErrors: [
          expect.objectContaining({ message: expect.stringContaining('hung failed') }),
        ],
      });
    } finally {
      spy.mockRestore();
    }
  });
});

describe('built-in anchors', () => {
  it('give every request a time limit', async () => {
    const signals: Array<AbortSignal | null | undefined> = [];
    async function fake(_url: RequestInfo | URL, init?: RequestInit): Promise<Response> {
      signals.push(init?.signal);

      return new Response(null, { status: 404 });
    }

    const webhook = webhookAnchor({
      url: 'https://a.test/in',
      read: { url: 'https://a.test/out' },
      fetch: fake,
    });
    const s3 = s3Anchor({
      bucket: 'anchor-bucket',
      region: 'eu-west-1',
      accessKeyId: 'AK',
      secretAccessKey: 'SK',
      lock: 'bucket',
      fetch: fake,
    });

    await webhook.publish({} as never).catch(() => {});
    await webhook.fetch!('t', 1);
    await s3.publish({ tenantId: 't', sequence: 1 } as never).catch(() => {});
    await s3.fetch!('t', 1);

    expect(signals).toHaveLength(4);
    expect(signals.every((signal) => signal instanceof AbortSignal)).toBe(true);
  });
});
