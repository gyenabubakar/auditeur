import { toHex, utf8 } from '~/encoding.ts';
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
  const amzDate = now
    .toISOString()
    .replaceAll(/[-:]/g, '')
    .replace(/\.\d{3}/, '');
  const day = amzDate.slice(0, 8);
  const payloadHash = await sha256Hex(request.body ?? new Uint8Array());
  const headers: Record<string, string> = {
    ...request.headers,
    host: request.url.host,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
  };

  if (credentials.sessionToken !== undefined) {
    headers['x-amz-security-token'] = credentials.sessionToken;
  }

  const lower = new Map(
    Object.entries(headers).map((entry) => [entry[0].toLowerCase(), entry[1].trim()]),
  );
  const names = [...lower.keys()].sort();
  const signedHeaders = names.join(';');
  const canonical = [
    request.method,
    request.url.pathname,
    canonicalQuery(request.url.searchParams),
    names.map((name) => `${name}:${lower.get(name)}\n`).join(''),
    signedHeaders,
    payloadHash,
  ].join('\n');

  const scope = `${day}/${credentials.region}/s3/aws4_request`;
  const toSign = ['AWS4-HMAC-SHA256', amzDate, scope, await sha256Hex(canonical)].join('\n');

  let key: Uint8Array<ArrayBuffer> = utf8(`AWS4${credentials.secretAccessKey}`);

  for (const part of [day, credentials.region, 's3', 'aws4_request']) key = await hmac(key, part);

  const signature = toHex(await hmac(key, toSign));

  delete headers.host;

  return {
    ...headers,
    authorization: `AWS4-HMAC-SHA256 Credential=${credentials.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
  };
}

/** Encodes one path segment or query value as S3 wants: RFC 3986, nothing else left as is. */
export function s3Encode(text: string): string {
  return encodeURIComponent(text).replaceAll(
    /[!'()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

/** Query parameters encoded, then sorted by name and then by value. */
function canonicalQuery(params: URLSearchParams): string {
  return [...params]
    .map((pair) => `${s3Encode(pair[0])}=${s3Encode(pair[1])}`)
    .sort(byNameThenValue)
    .join('&');
}

function byNameThenValue(a: string, b: string): number {
  const [nameA, valueA] = a.split('=') as [string, string];
  const [nameB, valueB] = b.split('=') as [string, string];

  if (nameA !== nameB) return nameA < nameB ? -1 : 1;

  if (valueA === valueB) return 0;

  return valueA < valueB ? -1 : 1;
}

async function hmac(key: Uint8Array<ArrayBuffer>, text: string): Promise<Uint8Array<ArrayBuffer>> {
  const imported = await crypto.subtle.importKey(
    'raw',
    key,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );

  return new Uint8Array(await crypto.subtle.sign('HMAC', imported, utf8(text)));
}
