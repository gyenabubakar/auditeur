import { AwsV4Signer } from 'aws4fetch';
import { AuditConfigError } from '~/errors.ts';
import { sha256Hex } from '~/seal-hash.ts';

export interface S3Credentials {
  accessKeyId: string;
  secretAccessKey: string;
  /** For temporary credentials. */
  sessionToken?: string;
  region: string;
}

export interface SignedRequest {
  method: 'GET' | 'PUT';
  url: URL;
  headers: Record<string, string>;
  body?: Uint8Array<ArrayBuffer>;
}

/**
 * Signs an S3 request with AWS Signature Version 4, so the anchor needs no AWS SDK.
 * `url` must already have its path and query encoded the way S3 expects.
 */
export async function signS3Request(
  request: SignedRequest,
  credentials: S3Credentials,
  now = new Date(),
): Promise<Record<string, string>> {
  const signer = new AwsV4Signer({
    method: request.method,
    url: request.url.toString(),
    headers: {
      ...request.headers,
      // Signs the body itself: aws4fetch would otherwise send UNSIGNED-PAYLOAD.
      'x-amz-content-sha256': await sha256Hex(request.body ?? new Uint8Array()),
    },
    accessKeyId: credentials.accessKeyId,
    secretAccessKey: credentials.secretAccessKey,
    ...(credentials.sessionToken === undefined ? {} : { sessionToken: credentials.sessionToken }),
    service: 's3',
    region: credentials.region,
    datetime: now.toISOString().replaceAll(/[-:]|\.\d{3}/g, ''),
    // Signs content-type too, which aws4fetch leaves out by default.
    allHeaders: true,
  });
  const signed = await signer.sign();

  return Object.fromEntries(signed.headers);
}

interface S3Place {
  bucket: string;
  region: string;
  prefix: string;
}

/**
 * Refuses a bucket, region or prefix that would change where a request goes: the bucket and
 * region are part of the host name, so `evil.example#` would send it to another host, and a
 * `..` in the prefix would write outside it.
 */
export function checkS3Place(owner: string, place: S3Place): void {
  if (!/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(place.bucket)) {
    throw new AuditConfigError(`${owner}: \`bucket\` is not a valid S3 bucket name`);
  }

  if (!/^[a-z0-9-]+$/.test(place.region)) {
    throw new AuditConfigError(`${owner}: \`region\` is not a valid region, such as eu-west-1`);
  }

  if (
    place.prefix.startsWith('/') ||
    place.prefix.split('/').some((part) => /^\.\.?$/.test(part))
  ) {
    throw new AuditConfigError(`${owner}: \`prefix\` must not start with / or hold . or ..`);
  }
}

/**
 * Where S3 serves a bucket when there is no custom endpoint. A bucket name with dots goes in the
 * path, as S3's certificate covers only one name before `.s3.`; China regions use `amazonaws.com.cn`.
 */
export function s3Origin(bucket: string, region: string): string {
  const host = `s3.${region}.amazonaws.com${region.startsWith('cn-') ? '.cn' : ''}`;

  return bucket.includes('.') ? `https://${host}/${bucket}` : `https://${bucket}.${host}`;
}

/** A tenant or stream ID as exactly one key segment: `/` is encoded, `.` and `..` are refused. */
export function s3Segment(id: string): string {
  if (id === '.' || id === '..') throw new Error(`"${id}" cannot be used in an S3 key`);

  return s3Encode(id);
}

/** Encodes one path segment or query value as S3 wants: RFC 3986, nothing else left as is. */
export function s3Encode(text: string): string {
  return encodeURIComponent(text).replaceAll(
    /[!'()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}
