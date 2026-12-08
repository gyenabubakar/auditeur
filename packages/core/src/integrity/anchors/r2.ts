import { parseCheckpoint } from '~/integrity/checkpoint.ts';
import type { Anchor } from '~/integrity/anchor.ts';
import { s3Anchor } from './s3.ts';
import type { S3AnchorOptions } from './s3.ts';

export interface R2AnchorOptions {
  /** Your Cloudflare account id: the endpoint is `https://<accountId>.r2.cloudflarestorage.com`. */
  accountId: string;
  /** From an R2 API token with read and write access to the bucket. */
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
  prefix?: string;
  /** Defaults to `r2`. */
  name?: string;
  fetch?: typeof fetch;
}

/**
 * Cloudflare R2 through its S3 API, from any runtime. R2 has no per-object lock: add a
 * **bucket lock rule** on the prefix (dashboard or `wrangler r2 bucket lock add`), which
 * blocks both deletes and overwrites. Without the rule, this anchor protects nothing.
 */
export function r2Anchor(options: R2AnchorOptions): Anchor {
  const s3: S3AnchorOptions = {
    accessKeyId: options.accessKeyId,
    secretAccessKey: options.secretAccessKey,
    region: 'auto',
    bucket: options.bucket,
    endpoint: `https://${options.accountId}.r2.cloudflarestorage.com`,
    lock: 'bucket',
    name: options.name ?? 'r2',
  };

  if (options.prefix !== undefined) s3.prefix = options.prefix;
  if (options.fetch !== undefined) s3.fetch = options.fetch;

  return s3Anchor(s3);
}

/** The part of a Workers R2 binding (`env.MY_BUCKET`) this anchor uses. */
export interface R2BucketBinding {
  put(key: string, value: string): Promise<unknown>;
  get(key: string): Promise<{ text(): Promise<string> } | null>;
  list(options: {
    prefix: string;
    cursor?: string;
  }): Promise<{ objects: { key: string }[]; truncated: boolean; cursor?: string }>;
}

export interface R2BindingAnchorOptions {
  /** The R2 binding from your Worker's `env`. */
  bucket: R2BucketBinding;
  /** Defaults to `auditeur/`. */
  prefix?: string;
  /** Defaults to `r2`. */
  name?: string;
}

/**
 * Cloudflare R2 through a Workers binding: no credentials in code. As with `r2Anchor`, the
 * bucket needs a lock rule on the prefix, or this anchor protects nothing.
 */
export function r2BindingAnchor(options: R2BindingAnchorOptions): Anchor {
  const prefix = options.prefix ?? 'auditeur/';
  const { bucket } = options;

  function keyOf(tenantId: string, sequence: number): string {
    return `${prefix}${tenantId}/${String(sequence).padStart(20, '0')}.json`;
  }

  async function read(key: string) {
    const object = await bucket.get(key);

    if (object === null) return null;

    try {
      return parseCheckpoint(JSON.parse(await object.text()));
    } catch {
      return null;
    }
  }

  return {
    name: options.name ?? 'r2',

    async publish(checkpoint) {
      await bucket.put(keyOf(checkpoint.tenantId, checkpoint.sequence), JSON.stringify(checkpoint));

      return null;
    },

    fetch: (tenantId, sequence) => read(keyOf(tenantId, sequence)),

    async *list(tenantId) {
      let cursor: string | undefined;

      do {
        const page = await bucket.list(
          cursor === undefined
            ? { prefix: `${prefix}${tenantId}/` }
            : { prefix: `${prefix}${tenantId}/`, cursor },
        );

        for (const object of page.objects) {
          const checkpoint = await read(object.key);

          if (checkpoint !== null) yield checkpoint;
        }

        cursor = page.truncated ? page.cursor : undefined;
      } while (cursor !== undefined);
    },
  };
}
