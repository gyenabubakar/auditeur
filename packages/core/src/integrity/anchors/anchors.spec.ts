import { describe, expect, it } from 'vitest';
import type { Checkpoint } from '~/adapter.ts';
import { fileAnchor } from './file.ts';
import { r2Anchor } from './r2.ts';
import { s3Anchor } from './s3.ts';
import { signS3Request } from './sigv4.ts';
import { webhookAnchor } from './webhook.ts';

const env = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env;
const inWorkers = globalThis.navigator?.userAgent === 'Cloudflare-Workers';

function checkpoint(sequence: number, tenantId = 'tenant_acme'): Checkpoint {
  return {
    tenantId,
    sequence,
    headHash: 'a'.repeat(64),
    createdAt: '2026-03-01T00:00:00.000Z',
    keyId: 'sig_1',
    signature: `sig${sequence}`,
  };
}

async function collect<T>(items: AsyncIterable<T>): Promise<T[]> {
  const all: T[] = [];

  for await (const item of items) all.push(item);

  return all;
}

describe('webhookAnchor', () => {
  it('posts each checkpoint, and reads copies back from the read URL', async () => {
    const stored = new Map<string, string>();
    const calls: string[] = [];

    async function fake(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
      const url = new URL(String(input));

      calls.push(`${init?.method ?? 'GET'} ${url.pathname}`);

      if (init?.method === 'POST') {
        const body = JSON.parse(String(init.body)) as Checkpoint;

        stored.set(`${body.tenantId}/${body.sequence}`, String(init.body));

        return new Response(null, { status: 201, headers: { etag: '"e1"' } });
      }

      const copy = stored.get(
        `${url.searchParams.get('tenantId')}/${url.searchParams.get('sequence')}`,
      );

      return copy === undefined ? new Response(null, { status: 404 }) : new Response(copy);
    }

    const anchor = webhookAnchor({
      url: 'https://audit.example.com/in',
      read: { url: 'https://audit.example.com/out' },
      fetch: fake,
    });

    expect(await anchor.publish(checkpoint(1))).toBe('"e1"');
    expect(await anchor.fetch!('tenant_acme', 1)).toEqual(checkpoint(1));
    expect(await anchor.fetch!('tenant_acme', 2)).toBeNull();
    expect(calls).toEqual(['POST /in', 'GET /out', 'GET /out']);
  });

  it('has no read-back without a read URL, and throws on a failed post', async () => {
    const anchor = webhookAnchor({
      url: 'https://audit.example.com/in',
      fetch: async () => new Response(null, { status: 503 }),
    });

    expect(anchor.fetch).toBeUndefined();
    await expect(anchor.publish(checkpoint(1))).rejects.toThrow(/HTTP 503/);
  });
});

describe.skipIf(inWorkers || env === undefined)('fileAnchor', () => {
  it('appends copies and keeps the first one of each checkpoint', async () => {
    const path = `${env?.TMPDIR ?? '/tmp'}/auditeur-anchor-${crypto.randomUUID()}.ndjson`;
    const anchor = fileAnchor({ path });

    expect(await collect(anchor.list!('tenant_acme'))).toEqual([]);

    await anchor.publish(checkpoint(1));
    await anchor.publish({ ...checkpoint(1), signature: 'forged' });
    await anchor.publish(checkpoint(2, 'tenant_other'));

    expect(await collect(anchor.list!('tenant_acme'))).toEqual([checkpoint(1)]);
    expect(await anchor.fetch!('tenant_other', 2)).toEqual(checkpoint(2, 'tenant_other'));
  });
});

describe('signS3Request', () => {
  // The "GET Object" example from AWS's Signature Version 4 documentation for S3.
  it('matches the signature in the AWS documentation example', async () => {
    const headers = await signS3Request(
      {
        method: 'GET',
        url: new URL('https://examplebucket.s3.amazonaws.com/test.txt'),
        headers: { range: 'bytes=0-9' },
      },
      {
        accessKeyId: 'AKIAIOSFODNN7EXAMPLE',
        secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
        region: 'us-east-1',
      },
      new Date('2013-05-24T00:00:00Z'),
    );

    expect(headers.authorization).toBe(
      'AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41',
    );
  });
});

interface FakeObject {
  versionId: string;
  body: string;
  headers: Record<string, string>;
}

/**
 * A small S3 for tests: path-style URLs, versions, ListObjectVersions and ListObjectsV2. With
 * `bucketLock`, it refuses overwrites as an R2 bucket lock does.
 */
function fakeS3(options: { bucketLock?: boolean } = {}) {
  const objects = new Map<string, FakeObject[]>();
  let version = 0;

  async function fake(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    const url = new URL(String(input));
    const headers = init?.headers as Record<string, string>;

    if (!headers.authorization?.startsWith('AWS4-HMAC-SHA256 ')) {
      return new Response('<Error><Code>AccessDenied</Code></Error>', { status: 403 });
    }

    const key = decodeURIComponent(url.pathname.split('/').slice(2).join('/'));

    if (init?.method === 'PUT') {
      const versions = objects.get(key) ?? [];

      if (options.bucketLock === true && versions.length > 0) {
        return new Response('<Error><Code>ObjectLockedByBucketPolicy</Code></Error>', {
          status: 409,
        });
      }

      const body = new TextDecoder().decode(init.body as Uint8Array);

      version += 1;
      versions.push({ versionId: `v${version}`, body, headers });
      objects.set(key, versions);

      return new Response(null, { headers: { 'x-amz-version-id': `v${version}` } });
    }

    if (key === '') {
      const prefix = url.searchParams.get('prefix') ?? '';
      const keys = [...objects.keys()].filter((candidate) => candidate.startsWith(prefix)).sort();
      const xml = listXml(objects, keys, url.searchParams.has('versions'));

      return new Response(`<Result><IsTruncated>false</IsTruncated>${xml}</Result>`);
    }

    const versions = objects.get(key);
    const wanted = url.searchParams.get('versionId');
    let item = versions?.at(-1);

    if (wanted !== null) item = versions?.find((candidate) => candidate.versionId === wanted);

    return item === undefined ? new Response(null, { status: 404 }) : new Response(item.body);
  }

  return { fetch: fake, objects };
}

function listXml(objects: Map<string, FakeObject[]>, keys: string[], versions: boolean): string {
  if (!versions) return keys.map((found) => `<Contents><Key>${found}</Key></Contents>`).join('');

  return keys
    .flatMap((found) =>
      objects
        .get(found)!
        .map(
          (item, index) =>
            `<Version><Key>${found}</Key><VersionId>${item.versionId}</VersionId><LastModified>2026-03-01T00:00:0${index}.000Z</LastModified></Version>`,
        ),
    )
    .join('');
}

const FAKE_CREDENTIALS = { accessKeyId: 'AKID', secretAccessKey: 'secret', region: 'us-east-1' };

describe('s3Anchor', () => {
  it('locks each copy in compliance mode, and reads the first copy back after an overwrite', async () => {
    const s3 = fakeS3();
    const anchor = s3Anchor({
      ...FAKE_CREDENTIALS,
      endpoint: 'http://s3.test',
      bucket: 'audit',
      fetch: s3.fetch,
    });

    expect(await anchor.publish(checkpoint(1))).toBe('v1');
    await anchor.publish({ ...checkpoint(1), signature: 'forged' });
    await anchor.publish(checkpoint(2));

    const first = s3.objects.get('auditeur/tenant_acme/00000000000000000001.json')![0]!;

    expect(first.headers).toMatchObject({
      'x-amz-object-lock-mode': 'COMPLIANCE',
      'x-amz-sdk-checksum-algorithm': 'SHA256',
    });
    expect(await anchor.fetch!('tenant_acme', 1)).toEqual(checkpoint(1));
    expect(await anchor.fetch!('tenant_acme', 3)).toBeNull();
    expect((await collect(anchor.list!('tenant_acme'))).map((c) => c.signature).sort()).toEqual([
      'sig1',
      'sig2',
    ]);
  });

  it('in bucket-lock mode (R2), sends no lock headers and fails on an overwrite', async () => {
    const s3 = fakeS3({ bucketLock: true });
    const anchor = s3Anchor({
      ...FAKE_CREDENTIALS,
      endpoint: 'http://r2.test',
      bucket: 'audit',
      lock: 'bucket',
      fetch: s3.fetch,
    });

    await anchor.publish(checkpoint(1));
    await expect(anchor.publish({ ...checkpoint(1), signature: 'forged' })).rejects.toThrow(
      /ObjectLockedByBucketPolicy/,
    );

    expect(
      s3.objects.get('auditeur/tenant_acme/00000000000000000001.json')![0]!.headers,
    ).not.toHaveProperty('x-amz-object-lock-mode');
    expect(await collect(anchor.list!('tenant_acme'))).toEqual([checkpoint(1)]);
    expect(await anchor.fetch!('tenant_acme', 1)).toEqual(checkpoint(1));
  });
});

/** Opt-in: a real AWS bucket with Object Lock on. Copies are locked for one day. */
describe.skipIf(env?.AUDITEUR_S3_BUCKET === undefined)('s3Anchor on AWS', () => {
  it('locks copies and reads the first one back', async () => {
    const anchor = s3Anchor({
      accessKeyId: env!.AUDITEUR_S3_KEY!,
      secretAccessKey: env!.AUDITEUR_S3_SECRET!,
      region: env!.AUDITEUR_S3_REGION ?? 'us-east-1',
      bucket: env!.AUDITEUR_S3_BUCKET!,
      prefix: `test-${crypto.randomUUID()}/`,
      retainDays: 1,
    });

    await anchor.publish(checkpoint(1));
    await anchor.publish({ ...checkpoint(1), signature: 'forged' });

    expect(await anchor.fetch!('tenant_acme', 1)).toEqual(checkpoint(1));
    expect(await collect(anchor.list!('tenant_acme'))).toEqual([checkpoint(1)]);
  });
});

/** Opt-in: a real R2 bucket with a lock rule on the `test-` prefix. */
describe.skipIf(env?.AUDITEUR_R2_BUCKET === undefined)('r2Anchor on Cloudflare', () => {
  it('stores copies, and the bucket lock refuses an overwrite', async () => {
    const anchor = r2Anchor({
      accountId: env!.AUDITEUR_R2_ACCOUNT!,
      accessKeyId: env!.AUDITEUR_R2_KEY!,
      secretAccessKey: env!.AUDITEUR_R2_SECRET!,
      bucket: env!.AUDITEUR_R2_BUCKET!,
      prefix: `test-${crypto.randomUUID()}/`,
    });

    await anchor.publish(checkpoint(1));
    await expect(anchor.publish({ ...checkpoint(1), signature: 'forged' })).rejects.toThrow();

    expect(await anchor.fetch!('tenant_acme', 1)).toEqual(checkpoint(1));
    expect(await collect(anchor.list!('tenant_acme'))).toEqual([checkpoint(1)]);
  });
});
