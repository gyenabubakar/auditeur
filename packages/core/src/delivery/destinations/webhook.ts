import { toHex, utf8 } from '~/encoding.ts';
import type { StorableDestination } from '~/delivery/types.ts';
import { defaultFetch, expectOk, pick, requireText, requireUrl, storable } from './shared.ts';

export interface WebhookOptions {
  url: string;
  /** Signs each request. The receiver checks it with `verifyWebhookSignature`. */
  secret: string;
  headers?: Record<string, string>;
  /** For tests. Defaults to the global `fetch`. */
  fetch?: typeof fetch;
}

export interface VerifyWebhookSignatureOptions {
  secret: string;
  /** The `X-Auditeur-Signature` header. */
  header: string;
  /** The raw request body, as received. */
  body: string;
  /** How old the signature may be, in seconds. Defaults to 300. A negative or non-finite value fails every check. */
  toleranceSeconds?: number;
  /** For tests. Defaults to the current time. */
  now?: Date;
}

async function sign(secret: string, timestamp: number, body: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    utf8(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );

  return toHex(new Uint8Array(await crypto.subtle.sign('HMAC', key, utf8(`${timestamp}.${body}`))));
}

function sameText(a: string, b: string): boolean {
  if (a.length !== b.length) return false;

  let diff = 0;

  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);

  return diff === 0;
}

/** Posts each batch as JSON, signed with `X-Auditeur-Signature: t=<seconds>,v1=<hex HMAC>`. */
export function webhook(options: WebhookOptions): StorableDestination {
  const url = requireUrl('webhook', 'url', options.url);
  const secret = requireText('webhook', 'secret', options.secret);
  const send = defaultFetch(options.fetch);

  return storable(
    { type: 'webhook', config: { url, secret, ...pick(options, ['headers']) } },
    async (batch) => {
      const body = JSON.stringify({
        tenantId: batch.tenantId,
        streamId: batch.streamId,
        fromSequence: batch.fromSequence,
        toSequence: batch.toSequence,
        checkpoint: batch.checkpoint,
        entries: batch.entries,
      });
      const timestamp = Math.floor(Date.now() / 1000);
      const signature = await sign(secret, timestamp, body);
      const response = await send(url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...options.headers,
          'x-auditeur-signature': `t=${timestamp},v1=${signature}`,
        },
        body,
      });

      await expectOk('Webhook delivery', response);
    },
  );
}

/** For receivers: true when the header matches the body, and is not older than the tolerance. */
export async function verifyWebhookSignature(
  options: VerifyWebhookSignatureOptions,
): Promise<boolean> {
  const parts = new Map<string, string>();

  for (const part of options.header.split(',')) {
    const index = part.indexOf('=');

    if (index > 0) parts.set(part.slice(0, index).trim(), part.slice(index + 1).trim());
  }

  const timestamp = Number(parts.get('t'));
  const given = parts.get('v1');

  if (!Number.isInteger(timestamp) || given === undefined) return false;

  const nowSeconds = Math.floor((options.now ?? new Date()).getTime() / 1000);
  const tolerance = options.toleranceSeconds ?? 300;

  if (!Number.isFinite(nowSeconds) || !Number.isFinite(tolerance) || tolerance < 0) return false;

  if (Math.abs(nowSeconds - timestamp) > tolerance) return false;

  return sameText(await sign(options.secret, timestamp, options.body), given);
}
