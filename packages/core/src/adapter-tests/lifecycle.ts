import { expect, it } from 'vitest';
import { createInstance } from '~/auditeur.ts';
import { AuditHoldError } from '~/errors.ts';
import { certificateSignatureValid, signPurge } from '~/integrity/records.ts';
import { generateSigningKey, importSigningKey, importVerifyingKey } from '~/integrity/signing.ts';
import type { KeyStore } from '~/adapter.ts';
import type { Auditeur } from '~/auditeur-types.ts';
import type { AuditEntryView } from '~/query/view.ts';
import { FIXTURE_EVENTS, FIXTURE_SIZE, FIXTURE_TENANT, writeFixture } from './fixture.ts';
import type { ConformanceHarness } from './conformance.ts';

type WithHarness<Tx> = (fn: (harness: ConformanceHarness<Tx>) => Promise<void>) => Promise<void>;
type KeyStoreOf<Tx> = (adapter: ConformanceHarness<Tx>['adapter']) => Promise<KeyStore<unknown>>;

const TOM = 'usr_tom';
const OPERATOR = { tenantId: FIXTURE_TENANT, actor: { type: 'system' as const, name: 'privacy' } };
/** Every fixture entry happened in the first months of 2026, so `90d` puts them all past it. */
const RETENTION = { tiers: { standard: '90d', critical: '100y' }, default: 'standard' };

let privateKey: Promise<string> | undefined;

async function setup<Tx>(h: ConformanceHarness<Tx>, keyStoreOf: KeyStoreOf<Tx>) {
  privateKey ??= generateSigningKey();

  const audit = createInstance(
    {
      database: h.adapter,
      events: FIXTURE_EVENTS,
      keys: await keyStoreOf(h.adapter),
      signing: { current: { keyId: 'sig_lifecycle', privateKey: await privateKey } },
      checkpoints: { every: 1 },
      retention: RETENTION,
      // An anonymous actor's IP belongs to no one: it is under the entry's key, as sensitive.
      authorize: () => ({ allow: true, sensitive: 'decrypt' }),
    },
    true,
  ) as unknown as Auditeur<unknown>;

  await writeFixture(audit as never);

  function inContext<T>(fn: () => Promise<T>): Promise<T> {
    return audit.context.run(OPERATOR, fn);
  }

  async function read(filter: string): Promise<AuditEntryView[]> {
    const all: AuditEntryView[] = [];
    let cursor: string | null = null;

    do {
      const page = await inContext(() => audit.query({ filter, limit: 100, cursor }));

      all.push(...page.entries);
      cursor = page.nextCursor;
    } while (cursor !== null);

    return all;
  }

  return { audit, inContext, read };
}

/** The lifecycle part of conformance v5: holds, erasure, redaction and purge. */
export function describeLifecycle<Tx>(
  withHarness: WithHarness<Tx>,
  keyStoreOf: KeyStoreOf<Tx>,
): void {
  it('erases a person: found by id but not by email, their data unreadable, and the chain intact', () =>
    withHarness(async (h) => {
      const { audit, inContext, read } = await setup(h, keyStoreOf);

      expect(await read('affected_user:tom@acme.test')).toHaveLength(6);

      const receipt = await inContext(() => audit.erase({ subjectId: TOM, requestRef: 'DSR-1' }));

      expect(receipt).toMatchObject({ subjectId: TOM, requestRef: 'DSR-1', entriesAffected: 7 });
      expect(receipt.kidsDestroyed).toHaveLength(1);
      expect(await read('affected_user:tom@acme.test')).toHaveLength(0);

      const about = (await read(`affected_user:${TOM}`)).filter(
        (entry) => entry.action !== 'data.erased',
      );

      expect(about).toHaveLength(6);

      for (const entry of about) {
        expect(entry.affectedUser).toEqual({
          id: TOM,
          email: { $redacted: 'erased' },
          name: { $redacted: 'erased' },
        });
      }

      // A failed login is by an anonymous actor: its IP was never Tom's, so it stays readable.
      const denials = about.filter((entry) => entry.outcome === 'denied');

      expect(denials).toHaveLength(3);
      expect(denials.map((entry) => entry.origin?.ip)).toEqual(Array(3).fill('203.0.113.9'));

      const [record] = await read('action:data.erased');

      expect(record!.affectedUser).toEqual({ id: TOM, email: null, name: null });

      await audit.seal();
      expect(await audit.verify({ tenantId: FIXTURE_TENANT })).toMatchObject({
        ok: true,
        problems: [],
      });
    }));

  it('refuses to erase or redact what a hold covers, until it is released', () =>
    withHarness(async (h) => {
      const { audit, inContext, read } = await setup(h, keyStoreOf);
      const [denial] = await read('outcome:denied action:auth.*');
      const byFilter = await inContext(() =>
        audit.hold({ filter: 'action:auth.*', reason: 'case 7: break-in attempts' }),
      );

      await expect(inContext(() => audit.erase({ subjectId: TOM }))).rejects.toMatchObject({
        name: 'AuditHoldError',
        holdId: byFilter.holdId,
      });
      await expect(
        inContext(() => audit.redact({ entryId: denial!.id, reason: 'pasted a password' })),
      ).rejects.toBeInstanceOf(AuditHoldError);

      // A hold on other actions covers nothing of Tom's.
      const other = await inContext(() =>
        audit.hold({ filter: 'action:api_key.*', reason: 'case 8' }),
      );

      // An email nobody has would hold nothing: refused, not stored.
      await expect(
        inContext(() => audit.hold({ filter: 'affected_user:tom@acme.tset', reason: 'typo' })),
      ).rejects.toThrow(/No one in .* has the email tom@acme.tset/);

      await inContext(() => audit.release({ holdId: byFilter.holdId }));

      expect((await inContext(() => audit.holds())).map((hold) => hold.holdId)).toEqual([
        other.holdId,
      ]);

      const redacted = await inContext(() =>
        audit.redact({ entryId: denial!.id, reason: 'pasted a password' }),
      );

      expect(redacted.kidsDestroyed).toHaveLength(1);

      const [after] = (await read(`request_id:${denial!.requestId}`)).filter(
        (entry) => entry.id === denial!.id,
      );

      expect(after!.origin?.ip).toEqual({ $redacted: 'erased' });
      await expect(inContext(() => audit.erase({ subjectId: TOM }))).resolves.toBeDefined();
      expect(
        (await read('action:audit_log.hold_placed action:audit_log.hold_released'))
          .map((entry) => entry.action)
          .sort(),
      ).toEqual(['audit_log.hold_placed', 'audit_log.hold_placed', 'audit_log.hold_released']);
    }));

  it('purges what is past retention and under no hold, and verify still passes', () =>
    withHarness(async (h) => {
      const { audit, inContext, read } = await setup(h, keyStoreOf);

      const bob = await read('affected_user:usr_bob');

      await inContext(() => audit.hold({ subjectId: TOM, reason: 'case 9' }));
      // Most entries have no affected user: this hold must not keep those.
      await inContext(() => audit.hold({ filter: 'affected_user:usr_bob', reason: 'case 10' }));
      await audit.seal();

      const dry = await inContext(() => audit.purge({ dryRun: true }));
      // Tom's 7 entries and Bob's are held; the holds' own entries are recent.
      const past = FIXTURE_SIZE - 7 - bob.length;

      expect(bob.length).toBeGreaterThan(0);

      expect(dry.tiers.find((tier) => tier.tier === 'standard')).toMatchObject({
        count: past,
        deleted: 0,
      });

      const report = await inContext(() => audit.purge());

      expect(report.tiers.find((tier) => tier.tier === 'standard')).toMatchObject({
        count: past,
        deleted: past,
      });
      expect(await read(`affected_user:${TOM}`)).toHaveLength(6);
      expect(await read('action:audit_log.purged')).toHaveLength(1);

      await audit.seal();

      const verified = await audit.verify({ tenantId: FIXTURE_TENANT });

      expect(verified).toMatchObject({ ok: true, purged: past, problems: [] });

      let bundle = '';

      for await (const line of audit.exportBundle({ tenantId: FIXTURE_TENANT })) bundle += line;

      const { verifyBundle } = await import('~/integrity/verify-bundle.ts');

      expect(await verifyBundle([bundle], { publicKeys: await audit.publicKeys() })).toMatchObject({
        ok: true,
        purged: past,
      });
    }));

  it('catches an entry deleted without a purge record, and a record nobody signed', () =>
    withHarness(async (h) => {
      const { audit, read } = await setup(h, keyStoreOf);

      await audit.seal();

      const [victim] = await read('action:data.exported');

      await h.tamper.deleteEntry(FIXTURE_TENANT, victim!.id);

      const forger = await importSigningKey('sig_lifecycle', await generateSigningKey());

      await h.tamper.insertPurgeRecord(
        await signPurge(forger, {
          tenantId: FIXTURE_TENANT,
          purgeId: 'purge_forged',
          tier: 'standard',
          before: '2027-01-01T00:00:00.000Z',
          ranges: [[victim!.seal!.sequence, victim!.seal!.sequence]],
          count: 1,
          createdAt: '2027-01-01T00:00:00.000Z',
        }),
      );

      const kinds = (await audit.verify({ tenantId: FIXTURE_TENANT })).problems.map(
        (problem) => problem.kind,
      );

      expect(kinds.sort()).toEqual(['event_missing', 'purge_signature_invalid']);
    }));

  it('signs an erasure certificate once the sealer has sealed the erasure', () =>
    withHarness(async (h) => {
      const { audit, inContext } = await setup(h, keyStoreOf);
      const receipt = await inContext(() => audit.erase({ subjectId: TOM, requestRef: 'DSR-2' }));

      expect(
        await inContext(() => audit.erasureCertificate({ eventId: receipt.eventId })),
      ).toBeNull();
      expect(await audit.seal()).toMatchObject({ certificates: 1 });

      const certificate = await inContext(() =>
        audit.erasureCertificate({ eventId: receipt.eventId }),
      );
      const jwk = (await audit.publicKeys()).keys[0]!;

      expect(
        await certificateSignatureValid(await importVerifyingKey(jwk.kid, jwk), certificate!),
      ).toBe(true);
      expect(JSON.parse(certificate!.payload)).toMatchObject({
        kind: 'auditeur.erasure',
        subjectId: TOM,
        requestRef: 'DSR-2',
        entriesAffected: 7,
        eventId: receipt.eventId,
      });
    }));
}
