import { AuditConfigError } from '~/errors.ts';
import { fileAnchor } from '~/integrity/anchors/file.ts';
import { r2Anchor } from '~/integrity/anchors/r2.ts';
import { s3Anchor } from '~/integrity/anchors/s3.ts';
import { webhookAnchor } from '~/integrity/anchors/webhook.ts';
import type { Anchor } from '~/integrity/anchor.ts';
import type { S3AnchorOptions } from '~/integrity/anchors/s3.ts';

export type Env = Readonly<Record<string, string | undefined>>;

/**
 * An anchor to read from, as `verify --anchor` names it:
 *
 * - `s3://bucket/prefix/`: an S3 bucket with Object Lock. `AWS_ACCESS_KEY_ID`,
 *   `AWS_SECRET_ACCESS_KEY`, `AWS_REGION`, `AWS_SESSION_TOKEN` for temporary
 *   credentials (assumed roles, SSO), and `AWS_ENDPOINT_URL` for S3-compatible stores.
 * - `r2://bucket/prefix/`: a Cloudflare R2 bucket with a lock rule. `CLOUDFLARE_ACCOUNT_ID`,
 *   and the R2 token's S3 keys in `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY`.
 * - `file:path/to/anchor.ndjson`: a file anchor.
 * - `https://…`: a webhook anchor's read URL.
 */
export function anchorFrom(value: string, env: Env): Anchor {
  if (value.startsWith('file:')) {
    return fileAnchor({ path: value.slice('file:'.length).replace(/^\/\//, ''), name: value });
  }

  let url: URL;

  try {
    url = new URL(value);
  } catch {
    throw new AuditConfigError(`--anchor ${value} is not a URL: see auditeur verify --help`);
  }

  if (url.protocol === 'https:' || url.protocol === 'http:') {
    return webhookAnchor({ url: value, read: { url: value }, name: value });
  }

  const bucket = url.host;
  // The path is the anchor's `prefix`. None: the anchors' default, `auditeur/`.
  const path = decodeURIComponent(url.pathname.replace(/^\//, ''));
  const prefix = path === '' ? undefined : path;

  if (bucket === '' || (url.protocol !== 's3:' && url.protocol !== 'r2:')) {
    throw new AuditConfigError(
      `--anchor ${value}: use s3://bucket/prefix/, r2://bucket/prefix/, file:path or https://…`,
    );
  }

  const accessKeyId = needed(env, 'AWS_ACCESS_KEY_ID', value);
  const secretAccessKey = needed(env, 'AWS_SECRET_ACCESS_KEY', value);

  if (url.protocol === 'r2:') {
    const accountId = needed(env, 'CLOUDFLARE_ACCOUNT_ID', value);

    return r2Anchor({
      accountId,
      accessKeyId,
      secretAccessKey,
      bucket,
      name: value,
      ...(prefix === undefined ? {} : { prefix }),
    });
  }

  const options: S3AnchorOptions = {
    accessKeyId,
    secretAccessKey,
    region: env.AWS_REGION ?? env.AWS_DEFAULT_REGION ?? 'us-east-1',
    bucket,
    name: value,
  };

  if (prefix !== undefined) options.prefix = prefix;
  if (env.AWS_SESSION_TOKEN) options.sessionToken = env.AWS_SESSION_TOKEN;
  if (env.AWS_ENDPOINT_URL !== undefined) options.endpoint = env.AWS_ENDPOINT_URL;

  return s3Anchor(options);
}

function needed(env: Env, name: string, anchor: string): string {
  const value = env[name];

  if (value === undefined || value === '') {
    throw new AuditConfigError(`--anchor ${anchor} needs ${name} in the environment`);
  }

  return value;
}
