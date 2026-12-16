import { toBase64, utf8 } from '~/encoding.ts';
import { ANCHOR_TIMEOUT_MS } from '~/integrity/anchor.ts';
import { parseCheckpoint } from '~/integrity/checkpoint.ts';
import type { Checkpoint } from '~/adapter.ts';
import type { Anchor } from '~/integrity/anchor.ts';
import { checkS3Place, s3Encode, s3Origin, s3Segment, signS3Request } from './sigv4.ts';
import type { S3Credentials, SignedRequest } from './sigv4.ts';

export interface S3AnchorOptions extends S3Credentials {
  bucket: string;
  /**
   * For S3-compatible stores (MinIO, R2, …), such as `http://localhost:9000`: requests then
   * use path-style URLs. Leave it out for AWS.
   */
  endpoint?: string;
  /** Prepended to every object key. Defaults to `auditeur/`. */
  prefix?: string;
  /** How long each copy is locked, in days. Defaults to 2555 (7 years). */
  retainDays?: number;
  /** Defaults to `s3`. Two S3 anchors need two names. */
  name?: string;
  /**
   * `object-lock` (the default): each upload carries S3 Object Lock headers, in compliance
   * mode. `bucket`: the store has no per-object lock, and a bucket rule must block deletes
   * and overwrites instead (Cloudflare R2's bucket locks). Uploads and reads are then plain.
   */
  lock?: 'object-lock' | 'bucket';
  /** For tests. Defaults to the global `fetch`. */
  fetch?: typeof fetch;
}

const DAY_MS = 24 * 60 * 60_000;

/**
 * Writes each checkpoint to an S3 bucket with Object Lock in compliance mode: nobody, not
 * even the account's root user, can delete or shorten it before the retention date. The
 * bucket must have Object Lock (and so versioning) turned on.
 *
 * An overwrite only adds a newer version, so reads use the **oldest** version of each object:
 * the copy written first, which compliance mode keeps. With `lock: 'bucket'` there are no
 * versions: the bucket rule blocks overwrites, so the one copy is the first.
 */
export function s3Anchor(options: S3AnchorOptions): Anchor {
  const prefix = options.prefix ?? 'auditeur/';
  const retainDays = options.retainDays ?? 2555;

  checkS3Place('s3Anchor', { bucket: options.bucket, region: options.region, prefix });
  const send = options.fetch ?? globalThis.fetch.bind(globalThis);

  function url(key: string | null, query: Record<string, string> = {}): URL {
    const path = key === null ? '' : `/${key.split('/').map(s3Encode).join('/')}`;
    let base = `${s3Origin(options.bucket, options.region)}${path || '/'}`;

    if (options.endpoint !== undefined) {
      base = `${options.endpoint.replace(/\/$/, '')}/${s3Encode(options.bucket)}${path}`;
    }

    const result = new URL(base);

    for (const [name, value] of Object.entries(query)) result.searchParams.set(name, value);

    return result;
  }

  async function request(signed: SignedRequest): Promise<Response> {
    const headers = await signS3Request(signed, options);

    return send(signed.url, {
      method: signed.method,
      headers,
      body: signed.body ?? null,
      signal: AbortSignal.timeout(ANCHOR_TIMEOUT_MS),
    });
  }

  function get(target: URL): Promise<Response> {
    return request({ method: 'GET', url: target, headers: {} });
  }

  function keyOf(tenantId: string, sequence: number): string {
    return `${prefix}${s3Segment(tenantId)}/${String(sequence).padStart(20, '0')}.json`;
  }

  async function read(key: string, versionId: string | null): Promise<Checkpoint | null> {
    const response = await get(url(key, versionId === null ? {} : { versionId }));

    if (response.status === 404) return null;

    if (!response.ok) throw await failure('GET', response);

    try {
      return parseCheckpoint(JSON.parse(await response.text()));
    } catch {
      return null;
    }
  }

  /** The oldest version of every object under `keyPrefix`. */
  async function* oldestVersions(keyPrefix: string): AsyncGenerator<[string, string]> {
    const oldest = new Map<string, { id: string; at: string }>();
    let marker: Record<string, string> = {};

    for (;;) {
      const response = await get(url(null, { versions: '', prefix: keyPrefix, ...marker }));

      if (!response.ok) throw await failure('ListObjectVersions', response);

      const xml = await response.text();

      for (const version of xml.matchAll(/<Version>([\s\S]*?)<\/Version>/g)) {
        const key = xmlValue(version[1]!, 'Key');
        const id = xmlValue(version[1]!, 'VersionId');
        const at = xmlValue(version[1]!, 'LastModified');

        if (key === null || id === null || at === null) continue;

        const seen = oldest.get(key);

        if (seen === undefined || at < seen.at) oldest.set(key, { id, at });
      }

      if (xmlValue(xml, 'IsTruncated') !== 'true') break;

      marker = {
        'key-marker': xmlValue(xml, 'NextKeyMarker') ?? '',
        'version-id-marker': xmlValue(xml, 'NextVersionIdMarker') ?? '',
      };
    }

    for (const [key, { id }] of oldest) yield [key, id];
  }

  /** Every key under `keyPrefix`, for stores without versions, where a key never changes. */
  async function* keys(keyPrefix: string): AsyncGenerator<[string, null]> {
    let token: Record<string, string> = {};

    for (;;) {
      const response = await get(url(null, { 'list-type': '2', prefix: keyPrefix, ...token }));

      if (!response.ok) throw await failure('ListObjectsV2', response);

      const xml = await response.text();

      for (const item of xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) {
        const key = xmlValue(item[1]!, 'Key');

        if (key !== null) yield [key, null];
      }

      const next = xmlValue(xml, 'NextContinuationToken');

      if (xmlValue(xml, 'IsTruncated') !== 'true' || next === null) return;

      token = { 'continuation-token': next };
    }
  }

  const objectLock = (options.lock ?? 'object-lock') === 'object-lock';
  const copies = objectLock ? oldestVersions : keys;

  return {
    name: options.name ?? 's3',

    async publish(checkpoint) {
      const body = utf8(JSON.stringify(checkpoint));
      const headers: Record<string, string> = { 'content-type': 'application/json' };

      if (objectLock) {
        const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', body));

        // S3 needs a checksum on uploads that set a retention period.
        headers['x-amz-sdk-checksum-algorithm'] = 'SHA256';
        headers['x-amz-checksum-sha256'] = toBase64(digest);
        headers['x-amz-object-lock-mode'] = 'COMPLIANCE';
        headers['x-amz-object-lock-retain-until-date'] = new Date(
          Date.now() + retainDays * DAY_MS,
        ).toISOString();
      }

      const response = await request({
        method: 'PUT',
        url: url(keyOf(checkpoint.tenantId, checkpoint.sequence)),
        headers,
        body,
      });

      if (!response.ok) throw await failure('PUT', response);

      return response.headers.get('x-amz-version-id');
    },

    async fetch(tenantId, sequence) {
      const key = keyOf(tenantId, sequence);

      if (!objectLock) return read(key, null);

      for await (const [found, versionId] of oldestVersions(key)) {
        if (found === key) return read(key, versionId);
      }

      return null;
    },

    async *list(tenantId) {
      for await (const [key, versionId] of copies(`${prefix}${s3Segment(tenantId)}/`)) {
        const checkpoint = await read(key, versionId);

        if (checkpoint !== null) yield checkpoint;
      }
    },
  };
}

async function failure(what: string, response: Response): Promise<Error> {
  const text = await response.text().catch(() => '');
  const code = xmlValue(text, 'Code') ?? `HTTP ${response.status}`;

  return new Error(`S3 ${what} failed: ${code}`);
}

function xmlValue(xml: string, tag: string): string | null {
  const match = new RegExp(`<${tag}>([^<]*)</${tag}>`).exec(xml);

  return match === null ? null : unescapeXml(match[1]!);
}

function unescapeXml(text: string): string {
  return text
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&apos;', "'")
    .replaceAll('&amp;', '&');
}
