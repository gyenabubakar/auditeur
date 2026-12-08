// Real services, not fakes: an S3-compatible store with Object Lock, and Splunk. Each block is
// skipped unless its address is set:
//   AUDITEUR_S3_URL=… AUDITEUR_S3_ACCESS_KEY=… AUDITEUR_S3_SECRET_KEY=… pnpm -F auditeur test live
//   AUDITEUR_SPLUNK_URL=… AUDITEUR_SPLUNK_TOKEN=… pnpm -F auditeur test live
import { describe, expect, it } from 'vitest';
import { batchOf } from '~/_test/batch.ts';
import { s3Anchor } from '~/integrity/anchors/s3.ts';
import { signS3Request } from '~/integrity/anchors/sigv4.ts';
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
async function bucket(): Promise<string> {
  const name = `auditeur-${crypto.randomUUID().slice(0, 8)}`;
  const response = await s3Call('PUT', `/${name}`, { 'x-amz-bucket-object-lock-enabled': 'true' });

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
