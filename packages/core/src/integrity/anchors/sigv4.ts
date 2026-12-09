import { AwsV4Signer } from 'aws4fetch';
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

/** Encodes one path segment or query value as S3 wants: RFC 3986, nothing else left as is. */
export function s3Encode(text: string): string {
  return encodeURIComponent(text).replaceAll(
    /[!'()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}
