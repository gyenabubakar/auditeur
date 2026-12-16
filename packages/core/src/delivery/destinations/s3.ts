import { toBase64, utf8 } from '~/encoding.ts';
import {
  checkS3Place,
  s3Encode,
  s3Origin,
  s3Segment,
  signS3Request,
} from '~/integrity/anchors/sigv4.ts';
import type { StorableDestination } from '~/delivery/types.ts';
import { defaultFetch, expectOk, pick, requireBaseUrl, requireText, storable } from './shared.ts';

export interface S3Options {
  bucket: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  /** For temporary credentials. */
  sessionToken?: string;
  /**
   * For S3-compatible stores: requests use path-style URLs. A local one, such as
   * `http://localhost:9000`, needs `streams: { allowPrivateHosts: true }` on the instance.
   */
  endpoint?: string;
  /** Prepended to every object key. Defaults to `auditeur/`. */
  prefix?: string;
  /** Locks each object in S3 Object Lock compliance mode for this many days. */
  lockDays?: number;
  /** For tests. Defaults to the global `fetch`. */
  fetch?: typeof fetch;
}

const DAY_MS = 24 * 60 * 60_000;

function pad(value: number): string {
  return String(value).padStart(20, '0');
}

/** Writes each batch as one NDJSON object: one entry per line. */
export function s3(options: S3Options): StorableDestination {
  const bucket = requireText('s3', 'bucket', options.bucket);
  const region = requireText('s3', 'region', options.region);
  const accessKeyId = requireText('s3', 'accessKeyId', options.accessKeyId);
  const secretAccessKey = requireText('s3', 'secretAccessKey', options.secretAccessKey);
  const prefix = options.prefix ?? 'auditeur/';

  checkS3Place('s3', { bucket, region, prefix });

  const endpoint =
    options.endpoint === undefined ? undefined : requireBaseUrl('s3', 'endpoint', options.endpoint);
  const send = defaultFetch(options.fetch);
  const credentials = { accessKeyId, secretAccessKey, region, ...pick(options, ['sessionToken']) };
  const config = {
    bucket,
    region,
    accessKeyId,
    secretAccessKey,
    ...pick(options, ['sessionToken', 'prefix', 'lockDays']),
    ...(endpoint === undefined ? {} : { endpoint }),
  };

  return storable({ type: 's3', config }, async (batch) => {
    const first = batch.entries[0];

    if (first === undefined) return;

    const date = new Date(first.recordedAt).toISOString().slice(0, 10).replaceAll('-', '/');
    const key = [
      `${prefix}${s3Segment(batch.tenantId)}`,
      s3Segment(batch.streamId),
      date,
      `${pad(batch.fromSequence)}-${pad(batch.toSequence)}.ndjson`,
    ].join('/');
    const path = `/${key.split('/').map(s3Encode).join('/')}`;
    let base = `${s3Origin(bucket, region)}${path}`;

    if (endpoint !== undefined) {
      base = `${endpoint.replace(/\/$/, '')}/${s3Encode(bucket)}${path}`;
    }

    const url = new URL(base);

    const body = utf8(batch.entries.map((entry) => `${JSON.stringify(entry)}\n`).join(''));
    const headers: Record<string, string> = { 'content-type': 'application/x-ndjson' };

    if (options.lockDays !== undefined) {
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', body));

      headers['x-amz-sdk-checksum-algorithm'] = 'SHA256';
      headers['x-amz-checksum-sha256'] = toBase64(digest);
      headers['x-amz-object-lock-mode'] = 'COMPLIANCE';
      headers['x-amz-object-lock-retain-until-date'] = new Date(
        Date.now() + options.lockDays * DAY_MS,
      ).toISOString();
    }

    const signed = await signS3Request({ method: 'PUT', url, headers, body }, credentials);
    const response = await send(url, { method: 'PUT', headers: signed, body });

    await expectOk('S3 delivery', response);
  });
}
