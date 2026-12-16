import { ANCHOR_TIMEOUT_MS } from '~/integrity/anchor.ts';
import { parseCheckpoint } from '~/integrity/checkpoint.ts';
import type { Anchor } from '~/integrity/anchor.ts';

export interface WebhookAnchorOptions {
  /** Receives each checkpoint as a JSON `POST`. */
  url: string;
  headers?: Record<string, string>;
  /**
   * Where `verify()` reads copies back: `GET {url}?tenantId=…&sequence=…` must return the
   * checkpoint as JSON, or 404. Without it, `verify()` reports that this anchor was not checked.
   */
  read?: { url: string; headers?: Record<string, string> };
  /** Defaults to `webhook`. Two webhook anchors need two names. */
  name?: string;
  /** For tests. Defaults to the global `fetch`. */
  fetch?: typeof fetch;
}

/**
 * Sends each checkpoint to a server you or your customer run. The checkpoint is signed, so
 * the receiver can check it came from you with your public keys: no shared secret is needed.
 * The receiver must store each one once and never overwrite it.
 */
export function webhookAnchor(options: WebhookAnchorOptions): Anchor {
  const send = options.fetch ?? globalThis.fetch.bind(globalThis);
  const anchor: Anchor = {
    name: options.name ?? 'webhook',

    async publish(checkpoint) {
      const response = await send(options.url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...options.headers },
        body: JSON.stringify(checkpoint),
        signal: AbortSignal.timeout(ANCHOR_TIMEOUT_MS),
      });

      if (!response.ok) throw new Error(`Webhook anchor got HTTP ${response.status}`);

      return response.headers.get('etag');
    },
  };

  const { read } = options;

  if (read !== undefined) {
    anchor.fetch = async (tenantId, sequence) => {
      const url = new URL(read.url);

      url.searchParams.set('tenantId', tenantId);
      url.searchParams.set('sequence', String(sequence));

      const response = await send(url, {
        headers: read.headers ?? {},
        signal: AbortSignal.timeout(ANCHOR_TIMEOUT_MS),
      });

      if (response.status === 404) return null;

      if (!response.ok) throw new Error(`Webhook anchor read got HTTP ${response.status}`);

      try {
        return parseCheckpoint(await response.json());
      } catch {
        return null;
      }
    };
  }

  return anchor;
}
