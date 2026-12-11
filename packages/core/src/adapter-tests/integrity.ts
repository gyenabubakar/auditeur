import { expect, it } from 'vitest';
import { utf8 } from '~/encoding.ts';
import { signCheckpoint } from '~/integrity/checkpoint.ts';
import { checkpointTenant } from '~/integrity/checkpointer.ts';
import { generateSigningKey, importSigningKey, importVerifyingKey } from '~/integrity/signing.ts';
import { verifyChain } from '~/integrity/verify.ts';
import { sealHash, sha256Hex } from '~/seal-hash.ts';
import type { Checkpoint } from '~/adapter.ts';
import type { Anchor } from '~/integrity/anchor.ts';
import type { SigningKey, VerifyingKey } from '~/integrity/signing.ts';
import type { VerifyProblem } from '~/integrity/walk.ts';
import { row } from './rows.ts';
import type { ConformanceHarness } from './conformance.ts';

type WithHarness<Tx> = (fn: (harness: ConformanceHarness<Tx>) => Promise<void>) => Promise<void>;

const EVERY_ENTRY = { every: 1, maxAgeMs: 0 };
const RELAXED = { every: 1_000_000, maxAgeMs: 24 * 60 * 60_000 };

let keys: Promise<{ signer: SigningKey; verifier: VerifyingKey }> | undefined;

function testKeys(): Promise<{ signer: SigningKey; verifier: VerifyingKey }> {
  keys ??= (async () => {
    const signer = await importSigningKey('sig_conformance', await generateSigningKey());

    return { signer, verifier: await importVerifyingKey(signer.keyId, signer.publicJwk) };
  })();

  return keys;
}

/** Writes `count` entries one by one, then seals them. */
async function sealedEntries<Tx>(h: ConformanceHarness<Tx>, tenantId: string, count: number) {
  const rows = [];

  for (let index = 0; index < count; index++) {
    const entry = await row({ tenantId });

    await h.transaction((tx) => h.adapter.insert(tx, [entry]));
    rows.push(entry);
  }

  await h.adapter.seal(tenantId, { limit: 1000 });

  return rows;
}

/** Signs the tenant's head now, whatever the policy would say. */
async function signHead<Tx>(h: ConformanceHarness<Tx>, tenantId: string): Promise<Checkpoint> {
  const { signer } = await testKeys();
  const made = await checkpointTenant(h.adapter, tenantId, { key: signer, policy: EVERY_ENTRY });

  expect(made).not.toBeNull();

  return made!;
}

async function verify<Tx>(h: ConformanceHarness<Tx>, tenantId: string, anchors: Anchor[] = []) {
  const { verifier } = await testKeys();

  return verifyChain(
    h.adapter,
    { tenantId, anchors: anchors.length > 0 },
    { keys: new Map([[verifier.keyId, verifier]]), anchors, policy: RELAXED },
  );
}

function kinds(problems: VerifyProblem[]): string[] {
  return [...new Set(problems.map((problem) => problem.kind))].sort();
}

/** Recomputes every seal from `from` on, and the head, as someone with database access could. */
async function rewriteChain<Tx>(h: ConformanceHarness<Tx>, tenantId: string, from: number) {
  const links = await h.adapter.chain(tenantId, { fromSequence: 1, limit: 10_000 });
  let prevHash = from === 1 ? null : links[from - 2]!.hash;
  let last = { sequence: 0, hash: '' };

  for (const link of links.filter((candidate) => candidate.sequence >= from)) {
    const hash = await sealHash({
      tenantId,
      sequence: link.sequence,
      eventId: link.eventId,
      recordedAt: link.entry!.recordedAt,
      bodyHash: link.entry!.bodyHash,
      prevHash,
    });

    await h.tamper.setSeal(tenantId, link.sequence, { prevHash, hash });
    prevHash = hash;
    last = { sequence: link.sequence, hash };
  }

  await h.tamper.setHead(tenantId, last);
}

async function editBody<Tx>(h: ConformanceHarness<Tx>, tenantId: string, id: string) {
  const text = JSON.stringify({ format: 1, id, tenantId, action: 'conformance.row_edited' });

  await h.tamper.setBody(tenantId, id, { body: utf8(text), bodyHash: await sha256Hex(text) });
}

/** An anchor that keeps the first copy of each checkpoint, as an Object Lock bucket does. */
function memoryAnchor(): Anchor {
  const copies = new Map<string, Checkpoint>();

  return {
    name: 'conformance',
    async publish(checkpoint) {
      const key = `${checkpoint.tenantId}\u0000${checkpoint.sequence}`;

      if (!copies.has(key)) copies.set(key, { ...checkpoint });

      return null;
    },
    async fetch(tenantId, sequence) {
      return copies.get(`${tenantId}\u0000${sequence}`) ?? null;
    },
    async *list(tenantId) {
      for (const copy of copies.values()) if (copy.tenantId === tenantId) yield copy;
    },
  };
}

/** The integrity part of conformance v3: the chain, checkpoints, anchors and tampering. */
export function describeIntegrity<Tx>(withHarness: WithHarness<Tx>): void {
  it('reads the chain, the head, unsealed entries and the database clock', () =>
    withHarness(async (h) => {
      const rows = await sealedEntries(h, 'tenant_chain', 2);
      const late = await row({ tenantId: 'tenant_chain' });

      await h.transaction((tx) => h.adapter.insert(tx, [late]));

      const links = await h.adapter.chain('tenant_chain', { fromSequence: 1, limit: 10 });

      expect(links.map((link) => [link.sequence, link.eventId, link.entry?.id])).toEqual([
        [1, rows[0]!.id, rows[0]!.id],
        [2, rows[1]!.id, rows[1]!.id],
      ]);
      expect(links[1]!.prevHash).toBe(links[0]!.hash);
      expect(await h.adapter.chain('tenant_chain', { fromSequence: 2, limit: 10 })).toHaveLength(1);
      expect(await h.adapter.head('tenant_chain')).toEqual({ sequence: 2, hash: links[1]!.hash });
      expect(await h.adapter.head('tenant_none')).toBeNull();

      expect((await h.adapter.unsealed('tenant_chain', { limit: 10 })).map((e) => e.id)).toEqual([
        late.id,
      ]);
      expect(await h.adapter.now()).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
    }));

  it('lists tenants due a checkpoint, by count or by age, the longest waiting first', () =>
    withHarness(async (h) => {
      await sealedEntries(h, 'tenant_due_old', 1);
      // Seal times are in milliseconds: make sure the two tenants' differ.
      await new Promise((resolve) => setTimeout(resolve, 5));
      await sealedEntries(h, 'tenant_due_new', 2);

      function due(every: number, maxAgeMs: number, limit = 100) {
        return h.adapter.checkpointsDue({ every, maxAgeMs, limit });
      }

      expect(await due(2, 3_600_000)).toEqual(['tenant_due_new']);
      expect(await due(5, 3_600_000)).toEqual([]);
      expect(await due(5, 0)).toEqual(['tenant_due_old', 'tenant_due_new']);
      expect(await due(5, 0, 1)).toEqual(['tenant_due_old']);

      await signHead(h, 'tenant_due_old');

      expect(await due(5, 0)).toEqual(['tenant_due_new']);
    }));

  it('keeps the first checkpoint per sequence', () =>
    withHarness(async (h) => {
      await sealedEntries(h, 'tenant_cp', 2);

      const first = await signHead(h, 'tenant_cp');

      await h.adapter.insertCheckpoint({ ...first, signature: 'another' });

      expect(await h.adapter.latestCheckpoint('tenant_cp')).toEqual(first);
      expect(
        await h.adapter.checkpoints('tenant_cp', { fromSequence: 1, toSequence: null, limit: 10 }),
      ).toEqual([first]);
      expect(
        await h.adapter.checkpoints('tenant_cp', { fromSequence: 3, toSequence: null, limit: 10 }),
      ).toEqual([]);
      expect(await h.adapter.latestCheckpoint('tenant_none')).toBeNull();
    }));

  it('tracks which checkpoints each anchor holds', () =>
    withHarness(async (h) => {
      await sealedEntries(h, 'tenant_anchor', 1);

      const made = await signHead(h, 'tenant_anchor');

      async function mine(anchor: string) {
        return (await h.adapter.unanchored(anchor, { limit: 1000 })).filter(
          (candidate) => candidate.tenantId === 'tenant_anchor',
        );
      }

      expect(await mine('a')).toEqual([made]);
      expect((await h.adapter.anchorLag('a')).behind).toBeGreaterThanOrEqual(1);

      const receipt = {
        anchor: 'a',
        tenantId: 'tenant_anchor',
        sequence: 1,
        receipt: 'v1',
        disagrees: false,
      };

      await h.adapter.insertAnchorReceipt(receipt);
      await h.adapter.insertAnchorReceipt({ ...receipt, receipt: 'v2', disagrees: true });

      expect(await mine('a')).toEqual([]);
      expect(await mine('b')).toEqual([made]);
      expect((await h.adapter.anchorLag('a')).disagrees).toBe(0);

      const differs = `differs_${crypto.randomUUID()}`;

      await h.adapter.insertAnchorReceipt({ ...receipt, anchor: differs, disagrees: true });

      expect(await mine(differs)).toEqual([]);
      expect((await h.adapter.anchorLag(differs)).disagrees).toBe(1);
    }));

  it('verifies an untouched chain with its signed checkpoints and anchor copies', () =>
    withHarness(async (h) => {
      const anchor = memoryAnchor();

      await sealedEntries(h, 'tenant_ok', 3);
      await anchor.publish(await signHead(h, 'tenant_ok'));

      const report = await verify(h, 'tenant_ok', [anchor]);

      expect(report.problems).toEqual([]);
      expect(report).toMatchObject({ ok: true, checked: 3, checkpoints: 1 });
    }));

  it('catches a body edited without its seal', () =>
    withHarness(async (h) => {
      const rows = await sealedEntries(h, 'tenant_body', 3);
      const text = '{"edited":true}';

      await h.tamper.setBody('tenant_body', rows[1]!.id, {
        body: utf8(text),
        bodyHash: rows[1]!.bodyHash,
      });

      expect(kinds((await verify(h, 'tenant_body')).problems)).toEqual(['body_mismatch']);
    }));

  it('catches a search column edited on its own', () =>
    withHarness(async (h) => {
      const rows = await sealedEntries(h, 'tenant_column', 2);

      await h.tamper.setColumn('tenant_column', rows[0]!.id, {
        name: 'actorId',
        value: 'usr_someone_else',
      });

      const report = await verify(h, 'tenant_column');

      expect(report.problems).toEqual([
        { kind: 'projection_mismatch', sequence: 1, eventId: rows[0]!.id, column: 'actorId' },
      ]);
    }));

  it('catches a deleted seal and a deleted entry', () =>
    withHarness(async (h) => {
      const rows = await sealedEntries(h, 'tenant_deleted', 4);

      await h.tamper.deleteSeal('tenant_deleted', 2);
      await h.tamper.deleteEntry('tenant_deleted', rows[3]!.id);

      expect((await verify(h, 'tenant_deleted')).problems).toEqual([
        { kind: 'sequence_gap', from: 2, to: 2 },
        { kind: 'event_missing', sequence: 4, eventId: rows[3]!.id },
      ]);
    }));

  it('catches a chain rewritten without the signing key', () =>
    withHarness(async (h) => {
      const rows = await sealedEntries(h, 'tenant_rewrite', 3);
      const signed = await signHead(h, 'tenant_rewrite');

      await editBody(h, 'tenant_rewrite', rows[1]!.id);
      await rewriteChain(h, 'tenant_rewrite', 2);

      expect(kinds((await verify(h, 'tenant_rewrite')).problems)).toEqual([
        'checkpoint_mismatch',
        'projection_mismatch',
      ]);

      // Moving the checkpoint to the new hash breaks its signature instead.
      const head = await h.adapter.head('tenant_rewrite');

      await h.tamper.setCheckpoint({ ...signed, headHash: head!.hash });

      expect(kinds((await verify(h, 'tenant_rewrite')).problems)).toEqual([
        'checkpoint_signature_invalid',
        'projection_mismatch',
      ]);
    }));

  it('catches a chain rewritten and signed again with the key, through an anchor', () =>
    withHarness(async (h) => {
      const anchor = memoryAnchor();
      const rows = await sealedEntries(h, 'tenant_resigned', 3);
      const { signer } = await testKeys();
      const original = await signHead(h, 'tenant_resigned');

      await anchor.publish(original);
      await editBody(h, 'tenant_resigned', rows[0]!.id);
      await rewriteChain(h, 'tenant_resigned', 1);

      const head = await h.adapter.head('tenant_resigned');

      await h.tamper.setCheckpoint(
        await signCheckpoint(signer, { ...original, headHash: head!.hash }),
      );

      const report = await verify(h, 'tenant_resigned', [anchor]);

      expect(kinds(report.problems)).toEqual(['anchor_disagrees', 'projection_mismatch']);

      // Deleting the checkpoint instead leaves the anchor's copy without a match.
      await h.tamper.deleteCheckpoint('tenant_resigned', original.sequence);

      expect(kinds((await verify(h, 'tenant_resigned', [anchor])).problems)).toEqual([
        'checkpoint_missing',
        'projection_mismatch',
      ]);
    }));

  it('catches seals cut off the end of a signed chain', () =>
    withHarness(async (h) => {
      await sealedEntries(h, 'tenant_cut', 3);
      await signHead(h, 'tenant_cut');

      const links = await h.adapter.chain('tenant_cut', { fromSequence: 1, limit: 10 });

      await h.tamper.deleteSeal('tenant_cut', 3);
      await h.tamper.setHead('tenant_cut', { sequence: 2, hash: links[1]!.hash });

      expect((await verify(h, 'tenant_cut')).problems).toEqual([
        { kind: 'chain_truncated', sequence: 3 },
      ]);
    }));
}
