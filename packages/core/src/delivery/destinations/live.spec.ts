// Real services, not fakes: an S3-compatible store with Object Lock, and Splunk. Each block is
// skipped unless its address is set:
//   AUDITEUR_S3_URL=… AUDITEUR_S3_ACCESS_KEY=… AUDITEUR_S3_SECRET_KEY=… pnpm -F auditeur test live
//   AUDITEUR_SPLUNK_URL=… AUDITEUR_SPLUNK_TOKEN=… pnpm -F auditeur test live
import { describe, expect, it } from 'vitest';
import { batchOf } from '~/_test/batch.ts';
import { MemberRoleUpdated } from '~/_test/events.ts';
import { rewrittenHistory } from '~/_test/rewritten-history.ts';
import { createInstance } from '~/auditeur.ts';
import { runCli } from '~/cli/run.ts';
import { diff } from '~/diff.ts';
import { s3Anchor } from '~/integrity/anchors/s3.ts';
import { signS3Request } from '~/integrity/anchors/sigv4.ts';
import { generateSigningKey } from '~/integrity/signing.ts';
import { verifyBundle } from '~/integrity/verify-bundle.ts';
import { memoryAdapter } from '~/memory/adapter.ts';
import { TEST_KEK } from '~/testing/index.ts';
import type { Checkpoint } from '~/adapter.ts';
import type { AuditEntryView } from '~/query/view.ts';
import { s3 } from './s3.ts';
import { splunk } from './splunk.ts';

const env =
  (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};
const S3_URL = env.AUDITEUR_S3_URL ?? '';
const SPLUNK_URL = env.AUDITEUR_SPLUNK_URL;
const SPLUNK_TOKEN = env.AUDITEUR_SPLUNK_TOKEN;

const MINIO = {
  accessKeyId: env.AUDITEUR_S3_ACCESS_KEY ?? '',
  secretAccessKey: env.AUDITEUR_S3_SECRET_KEY ?? '',
  region: env.AUDITEUR_S3_REGION ?? 'us-east-1',
};

async function s3Call(method: 'GET' | 'PUT', path: string, headers: Record<string, string> = {}) {
  const url = new URL(path, S3_URL);
  const signed = await signS3Request({ method, url, headers }, MINIO);

  return fetch(url, { method, headers: signed });
}

/** A new bucket with Object Lock on, as both the destination and the anchor expect. */
async function bucket(objectLock = true): Promise<string> {
  const name = `auditeur-${crypto.randomUUID().slice(0, 8)}`;
  const headers: Record<string, string> = {};

  if (objectLock) headers['x-amz-bucket-object-lock-enabled'] = 'true';

  const response = await s3Call('PUT', `/${name}`, headers);

  expect(response.status).toBe(200);

  return name;
}

describe.skipIf(S3_URL === '')('S3 with Object Lock', () => {
  it('writes a locked NDJSON object per batch', async () => {
    const name = await bucket();

    await s3({ ...MINIO, bucket: name, endpoint: S3_URL, lockDays: 1 }).send(batchOf(2));

    const response = await s3Call(
      'GET',
      `/${name}/auditeur/tenant_acme/siem/2026/03/01/00000000000000000001-00000000000000000002.ndjson`,
    );
    const lines = (await response.text()).trim().split('\n');

    expect(response.status).toBe(200);
    expect(response.headers.get('x-amz-object-lock-mode')).toBe('COMPLIANCE');
    expect(lines.map((line) => (JSON.parse(line) as AuditEntryView).id)).toEqual(['ae_1', 'ae_2']);
  });

  it('anchors checkpoints and reads the first copy back after an overwrite', async () => {
    const anchor = s3Anchor({ ...MINIO, bucket: await bucket(), endpoint: S3_URL, retainDays: 1 });
    const checkpoint: Checkpoint = {
      tenantId: 'tenant_acme',
      sequence: 1,
      headHash: 'a'.repeat(64),
      createdAt: '2026-03-01T00:00:00.000Z',
      keyId: 'sig_1',
      signature: 'sig1',
    };

    await anchor.publish(checkpoint);
    await anchor.publish({ ...checkpoint, signature: 'forged' });

    expect(await anchor.fetch!('tenant_acme', 1)).toEqual(checkpoint);
  });

  // `bucket` mode is how R2 is read: no versions, ListObjectsV2. MinIO has no bucket lock rule,
  // so this bucket is a plain one.
  for (const lock of ['object-lock', 'bucket'] as const) {
    it(`catches a rewritten bundle, signed again with the real key (${lock} mode)`, async () => {
      const name = lock === 'bucket' ? await bucket(false) : await bucket();
      const anchor = s3Anchor({ ...MINIO, bucket: name, endpoint: S3_URL, retainDays: 1, lock });
      const { honest, rewritten, publicKeys } = await rewrittenHistory([anchor]);

      expect(await verifyBundle([rewritten], { publicKeys })).toMatchObject({ ok: true });
      expect(await verifyBundle([honest], { publicKeys, anchors: [anchor] })).toMatchObject({
        ok: true,
        notes: [],
      });
      expect((await verifyBundle([rewritten], { publicKeys, anchors: [anchor] })).problems).toEqual(
        [
          { kind: 'anchor_disagrees', anchor: 's3', sequence: 2 },
          { kind: 'anchor_disagrees', anchor: 's3', sequence: 4 },
        ],
      );
    });
  }

  it('catches it from the command line, with --anchor s3://', async () => {
    const name = await bucket();
    const anchor = s3Anchor({ ...MINIO, bucket: name, endpoint: S3_URL, retainDays: 1 });
    const { rewritten, publicKeys } = await rewrittenHistory([anchor]);
    let out = '';
    const code = await runCli(
      ['verify', '--bundle', 'b.ndjson', '--keys', 'keys.json', '--anchor', `s3://${name}`],
      {
        out: (text) => {
          out += text;
        },
        err: () => {},
        readFile: async () => JSON.stringify(publicKeys),
        async *readStream() {
          yield rewritten;
        },
        database: async () => null,
        now: () => new Date(),
        loadModule: async () => null,
        writeFile: async () => {},
        stopSignal: async () => {},
        env: {
          AWS_ACCESS_KEY_ID: MINIO.accessKeyId,
          AWS_SECRET_ACCESS_KEY: MINIO.secretAccessKey,
          AWS_REGION: MINIO.region,
          AWS_ENDPOINT_URL: S3_URL,
        },
      },
    );

    expect(code).toBe(1);
    expect(out).toContain(
      `Problem: {"kind":"anchor_disagrees","anchor":"s3://${name}","sequence":2}`,
    );
  });

  it('reports a restore once, and keeps sending later checkpoints', async () => {
    const anchor = s3Anchor({ ...MINIO, bucket: await bucket(), endpoint: S3_URL, retainDays: 1 });
    const signing = { current: { keyId: 'sig_1', privateKey: await generateSigningKey() } };

    // The same key and anchor before and after: the second database is the restored backup.
    async function instance() {
      const database = memoryAdapter();
      const audit = createInstance(
        {
          database,
          events: { MemberRoleUpdated },
          keys: { kek: TEST_KEK },
          signing,
          checkpoints: { every: 1 },
          anchors: [anchor],
        },
        true,
      );

      return {
        audit,
        async sealOne() {
          await audit.context.run(
            { tenantId: 'tenant_acme', actor: { type: 'system', name: 'test' } },
            () =>
              database.transaction((tx) =>
                audit.log.MemberRoleUpdated({
                  tx,
                  target: { id: 'mem_1', name: 'Ada' },
                  affectedUser: { id: 'usr_ada', email: 'ada@example.com', name: 'Ada' },
                  changes: diff({ role: 'viewer' as const }, { role: 'admin' as const }),
                }),
              ),
          );

          return audit.seal();
        },
      };
    }

    expect(await (await instance()).sealOne()).toMatchObject({ anchored: 1, anchorErrors: [] });

    const restored = await instance();

    expect((await restored.sealOne()).anchorErrors).toEqual([
      expect.objectContaining({ message: expect.stringContaining('holds a different checkpoint') }),
    ]);
    expect((await restored.audit.health()).anchors[0]).toMatchObject({ behind: 0, disagrees: 1 });
    expect(await restored.sealOne()).toMatchObject({ anchored: 1, anchorErrors: [] });
    expect(
      (await restored.audit.verify({ tenantId: 'tenant_acme', anchors: true })).problems,
    ).toEqual([{ kind: 'anchor_disagrees', anchor: 's3', sequence: 1 }]);
  });
});

describe.skipIf(SPLUNK_URL === undefined || SPLUNK_TOKEN === undefined)(
  'Splunk HTTP Event Collector',
  () => {
    it('accepts a batch', async () => {
      await expect(
        splunk({ url: SPLUNK_URL!, token: SPLUNK_TOKEN! }).send(batchOf(3)),
      ).resolves.toBeUndefined();
    });
  },
);
