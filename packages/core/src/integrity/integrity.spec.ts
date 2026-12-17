import { describe, expect, it, vi } from 'vitest';
import { MemberRoleUpdated } from '~/_test/events.ts';
import { rewrittenHistory } from '~/_test/rewritten-history.ts';
import { createInstance } from '~/auditeur.ts';
import { diff } from '~/diff.ts';
import { AuditConfigError, AuditPermissionError, AuditValidationError } from '~/errors.ts';
import { memoryAdapter } from '~/memory/adapter.ts';
import { TEST_KEK } from '~/testing/index.ts';
import type { Checkpoint } from '~/adapter.ts';
import type { AuditeurOptions } from '~/auditeur-types.ts';
import type { MemoryTx } from '~/memory/tx.ts';
import { generateSigningKey } from './signing.ts';
import { verifyBundle } from './verify-bundle.ts';
import type { Anchor } from './anchor.ts';

const TENANT = 'tenant_acme';
const PRIVATE_KEY = await generateSigningKey();
const SIGNING = { current: { keyId: 'sig_1', privateKey: PRIVATE_KEY } };

function setup(extra: Partial<Omit<AuditeurOptions<MemoryTx>, 'events'>> = {}) {
  let now = new Date('2026-03-01T00:00:00.000Z');
  const database = memoryAdapter({ clock: () => now });
  const audit = createInstance(
    { database, events: { MemberRoleUpdated }, keys: { kek: TEST_KEK }, ...extra },
    true,
  );

  async function write(count: number, tenantId = TENANT) {
    await audit.context.run({ tenantId, actor: { type: 'system', name: 'test' } }, async () => {
      for (let index = 0; index < count; index++) {
        await database.transaction((tx) =>
          audit.log.MemberRoleUpdated({
            tx,
            target: { id: 'mem_1', name: 'Ada' },
            affectedUser: { id: 'usr_ada', email: 'ada@example.com', name: 'Ada' },
            changes: diff({ role: 'viewer' as const }, { role: 'admin' as const }),
          }),
        );
      }
    });
  }

  return {
    audit,
    database,
    write,
    tick(ms: number) {
      now = new Date(now.getTime() + ms);
    },
  };
}

function recordingAnchor(name = 'rec'): Anchor & { copies: Checkpoint[]; fail: boolean } {
  const anchor = {
    name,
    copies: [] as Checkpoint[],
    fail: false,
    async publish(checkpoint: Checkpoint) {
      if (anchor.fail) throw new Error('down');

      anchor.copies.push(checkpoint);

      return null;
    },
    async *list(tenantId: string) {
      for (const copy of anchor.copies) if (copy.tenantId === tenantId) yield copy;
    },
  };

  return anchor;
}

async function bundleText(source: AsyncIterable<string>): Promise<string> {
  let text = '';

  for await (const chunk of source) text += chunk;

  return text;
}

describe('checkpoints', () => {
  it('signs once enough entries are past the last checkpoint', async () => {
    const t = setup({ signing: SIGNING, checkpoints: { every: 3, maxAgeMs: 60_000 } });

    await t.write(2);

    expect((await t.audit.seal()).checkpoints).toBe(0);

    await t.write(1);

    expect((await t.audit.seal()).checkpoints).toBe(1);
    expect(await t.database.latestCheckpoint(TENANT)).toMatchObject({
      sequence: 3,
      keyId: 'sig_1',
    });
  });

  it('signs a quiet tail once it is old enough, and nothing more while idle', async () => {
    const t = setup({ signing: SIGNING, checkpoints: { every: 1000, maxAgeMs: 60_000 } });

    await t.write(2);
    await t.audit.seal();
    t.tick(59_000);

    expect((await t.audit.seal()).checkpoints).toBe(0);

    t.tick(2_000);

    expect((await t.audit.seal()).checkpoints).toBe(1);

    t.tick(10 * 60_000);

    expect((await t.audit.seal()).checkpoints).toBe(0);
  });

  it('never signs without signing.current: a web app with public keys only', async () => {
    const t = setup({ signing: { publicKeys: { sig_1: (await keysOf(SIGNING)).x } } });

    await t.write(1);
    t.tick(3_600_000);

    expect((await t.audit.seal()).checkpoints).toBe(0);
    expect((await t.audit.health()).signed).toBe(true);
  });
});

describe('anchors', () => {
  it('copies each checkpoint to every anchor, and retries a failed one on the next run', async () => {
    const good = recordingAnchor('good');
    const flaky = recordingAnchor('flaky');
    const t = setup({ signing: SIGNING, checkpoints: { every: 1 }, anchors: [good, flaky] });

    flaky.fail = true;
    await t.write(1);

    const first = await t.audit.seal();

    expect(first).toMatchObject({ checkpoints: 1, anchored: 1 });
    expect(first.anchorErrors).toHaveLength(1);
    expect((await t.audit.health()).anchors).toEqual([
      { name: 'good', behind: 0, oldestMs: null, disagrees: 0 },
      { name: 'flaky', behind: 1, oldestMs: 0, disagrees: 0 },
    ]);

    flaky.fail = false;

    expect(await t.audit.seal()).toMatchObject({ anchored: 1, anchorErrors: [] });
    expect(flaky.copies.map((copy) => copy.sequence)).toEqual([1]);
  });

  it('passes anchor failures to the sealer loop without stopping it', async () => {
    const anchor = recordingAnchor();
    const t = setup({ signing: SIGNING, checkpoints: { every: 1 }, anchors: [anchor] });
    const onError = vi.fn();

    anchor.fail = true;
    await t.write(1);

    const sealer = t.audit.startSealer({ intervalMs: 5, onError });

    await vi.waitFor(() => expect(onError).toHaveBeenCalled());
    anchor.fail = false;
    await vi.waitFor(() => expect(anchor.copies).toHaveLength(1));
    await sealer.stop();
  });

  it('counts a copy a write-once store already holds as sent, after its receipt was lost', async () => {
    const stored = new Map<number, Checkpoint>();
    const writeOnce: Anchor = {
      name: 'locked',
      async publish(checkpoint) {
        if (stored.has(checkpoint.sequence)) throw new Error('ObjectLockedByBucketPolicy');

        stored.set(checkpoint.sequence, checkpoint);

        return null;
      },
      fetch: async (_tenantId, sequence) => stored.get(sequence) ?? null,
    };

    const t = setup({ signing: SIGNING, checkpoints: { every: 1 } });

    await t.write(1);
    await t.audit.seal();

    // As if an earlier run wrote the copy, then died before writing its receipt.
    const checkpoint = (await t.database.latestCheckpoint(TENANT))!;

    stored.set(checkpoint.sequence, checkpoint);

    const sealer = createInstance(
      { database: t.database, events: {}, keys: { kek: TEST_KEK }, anchors: [writeOnce] },
      true,
    );

    expect(await sealer.seal()).toMatchObject({ anchored: 1, anchorErrors: [] });
    expect((await sealer.health()).anchors).toEqual([
      { name: 'locked', behind: 0, oldestMs: null, disagrees: 0 },
    ]);
  });

  it('publishes to an anchor whose credential can write but not read', async () => {
    const copies: Checkpoint[] = [];
    const writeOnly: Anchor = {
      name: 'write-only',
      async publish(checkpoint) {
        copies.push(checkpoint);

        return null;
      },
      fetch: async () => {
        throw new Error('403 Forbidden');
      },
    };

    const t = setup({ signing: SIGNING, checkpoints: { every: 1 }, anchors: [writeOnly] });

    await t.write(1);

    expect(await t.audit.seal()).toMatchObject({ anchored: 1, anchorErrors: [] });
    expect(copies).toHaveLength(1);
  });

  // After a restore from an old backup, the sealer signs new checkpoints at sequences the
  // anchors already hold copies of, from before the restore.
  async function restored(anchor: Anchor & { stored: Map<number, Checkpoint> }) {
    const before = setup({ signing: SIGNING, checkpoints: { every: 1 } });

    for (let sequence = 1; sequence <= 2; sequence++) {
      await before.write(1);
      await before.audit.seal();
    }

    for (const copy of await before.database.checkpoints(TENANT, {
      fromSequence: 1,
      toSequence: null,
      limit: 10,
    })) {
      anchor.stored.set(copy.sequence, copy);
    }

    // The restored database: a different entry at sequence 1, so a different checkpoint.
    const after = setup({ signing: SIGNING, checkpoints: { every: 1 }, anchors: [anchor] });

    after.tick(1000);
    await after.write(1);

    return after;
  }

  for (const [kind, overwrite] of [
    ['refuses overwrites (an R2 bucket lock)', 'refuse'],
    ['takes overwrites and keeps the first copy (S3 Object Lock, the file anchor)', 'keep'],
  ] as const) {
    it(`reports a restore and keeps going, when the anchor ${kind}`, async () => {
      const anchor = {
        name: 'locked',
        stored: new Map<number, Checkpoint>(),
        async publish(checkpoint: Checkpoint) {
          if (anchor.stored.has(checkpoint.sequence)) {
            if (overwrite === 'refuse') throw new Error('ObjectLockedByBucketPolicy');

            return 'v2';
          }

          anchor.stored.set(checkpoint.sequence, checkpoint);

          return 'v1';
        },
        fetch: async (_tenantId: string, sequence: number) => anchor.stored.get(sequence) ?? null,
      };

      const t = await restored(anchor);
      const first = await t.audit.seal();

      expect(first.anchored).toBe(0);
      expect(first.anchorErrors.map((error) => error.message)).toEqual([
        expect.stringContaining('Anchor locked holds a different checkpoint for tenant_acme at 1'),
      ]);

      const health = await t.audit.health();

      expect(health.anchors).toEqual([{ name: 'locked', behind: 0, oldestMs: null, disagrees: 1 }]);
      expect(health.warnings).toContainEqual(
        expect.stringContaining('Anchor locked holds 1 checkpoint that differs'),
      );

      // Sequence 2 is in the anchor too, from before the restore: it disagrees as well.
      await t.write(1);

      expect((await t.audit.seal()).anchorErrors).toHaveLength(1);

      // A later checkpoint is not blocked.
      await t.write(1);

      expect(await t.audit.seal()).toMatchObject({ anchored: 1, anchorErrors: [] });
      expect([...anchor.stored.keys()]).toEqual([1, 2, 3]);

      const report = await t.audit.verify({ tenantId: TENANT, anchors: true });

      expect(report.ok).toBe(false);
      expect(report.problems).toEqual([
        { kind: 'anchor_disagrees', anchor: 'locked', sequence: 2 },
        { kind: 'anchor_disagrees', anchor: 'locked', sequence: 1 },
      ]);
    });
  }

  it('refuses two anchors with one name', () => {
    expect(() => setup({ anchors: [recordingAnchor('x'), recordingAnchor('x')] })).toThrow(
      /Two anchors are named x/,
    );
  });
});

describe('health', () => {
  it('warns when the log is unsigned, when nothing anchors it, and with no retention', async () => {
    const retention = { tiers: { critical: '7y', standard: '1y' }, default: 'standard' };

    expect((await setup({ retention }).audit.health()).warnings).toEqual([
      expect.stringContaining('The log is unsigned'),
    ]);
    expect((await setup({ signing: SIGNING, retention }).audit.health()).warnings).toEqual([
      expect.stringContaining('No anchor is configured'),
    ]);
    expect(
      (await setup({ signing: SIGNING, anchors: [recordingAnchor()], retention }).audit.health())
        .warnings,
    ).toEqual([]);
    expect(
      (await setup({ signing: SIGNING, anchors: [recordingAnchor()] }).audit.health()).warnings,
    ).toEqual([expect.stringContaining('No retention option')]);
  });
});

describe('verify()', () => {
  it('checks the chain, the checkpoints and the anchors of a tenant', async () => {
    const anchor = recordingAnchor();
    const t = setup({ signing: SIGNING, checkpoints: { every: 2 }, anchors: [anchor] });

    await t.write(5);
    await t.audit.seal();

    const report = await t.audit.verify({ tenantId: TENANT, anchors: true });

    expect(report).toMatchObject({ ok: true, checked: 5, checkpoints: 1, problems: [] });
    expect(report.notes).toEqual([]);
  });

  it('says what it could not check: no keys, no readable anchor', async () => {
    const signer = setup({ signing: SIGNING, checkpoints: { every: 1 } });

    await signer.write(1);
    await signer.audit.seal();

    const blind = createInstance(
      {
        database: signer.database,
        events: {},
        keys: { kek: TEST_KEK },
        anchors: [{ name: 'push-only', publish: async () => null }],
      },
      true,
    );
    const report = await blind.verify({ tenantId: TENANT, anchors: true });

    expect(report.ok).toBe(true);
    expect(report.notes).toEqual([
      'No public keys were given, so checkpoint signatures were not checked.',
      'Anchor push-only cannot be read back, so it was not checked.',
    ]);
  });

  it('reports unsealed entries older than the limit', async () => {
    const t = setup();

    await t.write(1);
    t.tick(2 * 60 * 60_000);

    const report = await t.audit.verify({ tenantId: TENANT });

    expect(report.problems).toEqual([
      { kind: 'unsealed_too_old', eventId: expect.any(String), ageMs: 2 * 60 * 60_000 },
    ]);
  });

  it('reports a tail left unsigned for too long', async () => {
    const t = setup({ signing: SIGNING, checkpoints: { every: 1000, maxAgeMs: 60_000 } });

    await t.write(1);
    await t.database.seal(TENANT, { limit: 10 });
    t.tick(3 * 60_000);

    expect((await t.audit.verify({ tenantId: TENANT })).problems).toEqual([
      { kind: 'checkpoint_overdue', fromSequence: 1 },
    ]);
  });
});

describe('bundles', () => {
  it('exports a range that anyone can verify with the published keys', async () => {
    const t = setup({ signing: SIGNING, checkpoints: { every: 4 } });

    await t.write(4);
    await t.audit.seal();
    await t.write(2);
    await t.audit.seal();

    const text = await bundleText(t.audit.exportBundle({ tenantId: TENANT, from: 2, to: 3 }));
    const report = await verifyBundle([text], { publicKeys: await t.audit.publicKeys() });

    expect(report).toMatchObject({ ok: true, from: 2, to: 4, checked: 3, covered: true });
    expect(report.notes).toEqual([]);
  });

  it('logs a bundle export, and keeps one tenant out of another', async () => {
    const t = setup({ signing: SIGNING });

    await t.write(2);
    await t.audit.seal();
    await bundleText(t.audit.exportBundle({ tenantId: TENANT }));

    const logged = await t.audit.query({ tenantId: TENANT, filter: 'action:audit_log.exported' });

    expect(logged.entries.map((entry) => entry.metadata)).toEqual([
      { filter: '', format: 'bundle', count: expect.any(Number), complete: true },
    ]);

    const other = { tenantId: 'tenant_other', actor: { type: 'system', name: 'test' } } as const;

    await t.audit.context.run(other, async () => {
      await expect(bundleText(t.audit.exportBundle({ tenantId: TENANT }))).rejects.toThrow(
        AuditPermissionError,
      );
      await expect(t.audit.streams.list({ tenantId: TENANT })).rejects.toThrow(
        AuditPermissionError,
      );
      await expect(t.audit.hold({ tenantId: TENANT, reason: 'case 1' })).rejects.toThrow(
        AuditPermissionError,
      );
      await expect(t.audit.erase({ tenantId: TENANT, subjectId: 'usr_zoe' })).rejects.toThrow(
        AuditPermissionError,
      );
    });
  });

  it('exports the smallest range that proves one entry', async () => {
    const t = setup({ signing: SIGNING, checkpoints: { every: 3 } });

    await t.write(3);
    await t.audit.seal();
    await t.write(1);
    await t.audit.seal();

    const second = (await t.database.chain(TENANT, { fromSequence: 2, limit: 1 }))[0]!;

    await expect(
      bundleText(t.audit.exportBundle({ tenantId: TENANT, eventId: second.eventId, from: 1 })),
    ).rejects.toThrow(AuditValidationError);

    const text = await bundleText(
      t.audit.exportBundle({ tenantId: TENANT, eventId: second.eventId }),
    );
    const report = await verifyBundle(text.split(/(?<=\n)/));

    expect(report).toMatchObject({ ok: false, trusted: false, from: 2, to: 3, covered: true });
    expect(report.problems).toEqual([]);
    expect(report.notes).toEqual([expect.stringContaining('keys inside it were used')]);
    expect(
      await verifyBundle(text.split(/(?<=\n)/), { publicKeys: await t.audit.publicKeys() }),
    ).toMatchObject({ ok: true, trusted: true });
  });

  it('fails a bundle that was edited, signed by an unknown key, or not covered', async () => {
    const t = setup({ signing: SIGNING, checkpoints: { every: 2 } });

    await t.write(2);
    await t.audit.seal();
    await t.write(1);
    await t.audit.seal();

    const text = await bundleText(t.audit.exportBundle({ tenantId: TENANT }));
    const lines = text.trim().split('\n');
    const link = JSON.parse(lines.at(-2)!) as { entry: { bodyHash: string } };

    link.entry.bodyHash = '0'.repeat(64);

    const edited = [...lines.slice(0, -2), JSON.stringify(link), lines.at(-1)!].join('\n');
    const other = setup({
      signing: { current: { keyId: 'sig_1', privateKey: await generateSigningKey() } },
    });

    expect((await verifyBundle([edited])).problems.map((p) => p.kind)).toEqual([
      'hash_mismatch',
      'body_mismatch',
    ]);
    expect(
      (await verifyBundle([text], { publicKeys: await other.audit.publicKeys() })).problems,
    ).toEqual([{ kind: 'checkpoint_signature_invalid', sequence: 2, keyId: 'sig_1' }]);
    expect(await verifyBundle([text])).toMatchObject({ ok: false, covered: false, to: 3 });
    expect(await verifyBundle(['not json\n'])).toMatchObject({ ok: false });
  });

  it('refuses a bundle whose range was emptied, even with its signed checkpoint kept', async () => {
    const t = setup({ signing: SIGNING, checkpoints: { every: 3 } });

    await t.write(3);
    await t.audit.seal();

    const lines = (await bundleText(t.audit.exportBundle({ tenantId: TENANT }))).trim().split('\n');
    const header = { ...JSON.parse(lines[0]!), from: 4, to: 3 };
    const emptied = [
      JSON.stringify(header),
      ...lines.slice(1).filter((l) => !l.includes('"link"')),
    ];
    const report = await verifyBundle([emptied.join('\n')], {
      publicKeys: await t.audit.publicKeys(),
    });

    expect(report).toMatchObject({ ok: false, covered: false });
    expect(report.problems).toEqual([
      { kind: 'bundle_malformed', line: 1, reason: 'the range has no entries' },
    ]);
  });

  it('catches a rewritten bundle, signed again with the real key, by its anchors', async () => {
    const listed = recordingAnchor('listed');
    const fetched: Anchor = {
      name: 'fetched',
      publish: async () => null,
      fetch: async (_tenantId, sequence) =>
        listed.copies.find((copy) => copy.sequence === sequence) ?? null,
    };

    const { honest, rewritten, publicKeys } = await rewrittenHistory([listed]);

    // The keys alone cannot tell the two apart.
    expect(await verifyBundle([rewritten], { publicKeys })).toMatchObject({ ok: true });

    const report = await verifyBundle([rewritten], { publicKeys, anchors: [listed, fetched] });

    expect(report.ok).toBe(false);
    expect(report.problems).toEqual([
      { kind: 'anchor_disagrees', anchor: 'listed', sequence: 2 },
      { kind: 'anchor_disagrees', anchor: 'listed', sequence: 4 },
      { kind: 'anchor_disagrees', anchor: 'fetched', sequence: 4 },
      { kind: 'anchor_disagrees', anchor: 'fetched', sequence: 2 },
    ]);
    expect(await verifyBundle([honest], { publicKeys, anchors: [listed, fetched] })).toMatchObject({
      ok: true,
      problems: [],
      notes: [],
    });
  });

  it('reports anchored checkpoints a bundle lacks, and says when the anchor is behind', async () => {
    const anchor = recordingAnchor();
    const { honest, publicKeys } = await rewrittenHistory([anchor]);
    const withoutFirst = honest
      .split('\n')
      .filter((line) => !(line.includes('"checkpoint"') && line.includes('"sequence":2,')))
      .join('\n');

    expect(
      (await verifyBundle([withoutFirst], { publicKeys, anchors: [anchor] })).problems,
    ).toEqual([{ kind: 'checkpoint_missing', anchor: 'rec', sequence: 2 }]);

    const [first, last] = anchor.copies;

    anchor.copies.splice(0, 2, last!);
    expect((await verifyBundle([honest], { publicKeys, anchors: [anchor] })).problems).toEqual([
      { kind: 'anchor_missing', anchor: 'rec', sequence: 2 },
    ]);

    anchor.copies.splice(0, 1, first!);

    const behind = await verifyBundle([honest], { publicKeys, anchors: [anchor] });

    expect(behind).toMatchObject({ ok: true, problems: [] });
    expect(behind.notes).toEqual([
      'Anchor rec has no copy of the checkpoint at 4 yet, so it does not prove the last entries of the bundle.',
    ]);
  });
});

describe('signing config', () => {
  it('publishes the public keys as JWKS, including the current one', async () => {
    const jwks = await setup({ signing: SIGNING }).audit.publicKeys();

    expect(jwks.keys).toEqual([
      { kty: 'OKP', crv: 'Ed25519', x: expect.any(String), kid: 'sig_1', alg: 'EdDSA', use: 'sig' },
    ]);
  });

  it('refuses a bad key, a bad key id, and a public key that is not the current one', async () => {
    await expect(
      setup({ signing: { current: { keyId: 'sig_1', privateKey: 'nope' } } }).audit.publicKeys(),
    ).rejects.toThrow(AuditConfigError);
    await expect(
      setup({ signing: { current: { keyId: 'a b', privateKey: PRIVATE_KEY } } }).audit.publicKeys(),
    ).rejects.toThrow(/key id/);

    const otherX = (
      await keysOf({ current: { keyId: 'k', privateKey: await generateSigningKey() } })
    ).x;

    await expect(
      setup({ signing: { ...SIGNING, publicKeys: { sig_1: otherX } } }).audit.publicKeys(),
    ).rejects.toThrow(/not the public half/);
    expect(() => setup({ checkpoints: { every: 0 } })).toThrow(/checkpoints.every/);
  });
});

async function keysOf(signing: NonNullable<AuditeurOptions<MemoryTx>['signing']>) {
  return (await setup({ signing }).audit.publicKeys()).keys[0]!;
}
