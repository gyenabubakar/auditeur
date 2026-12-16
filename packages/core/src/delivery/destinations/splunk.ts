import type { StorableDestination } from '~/delivery/types.ts';
import { defaultFetch, failure, pick, requireBaseUrl, requireText, storable } from './shared.ts';

export interface SplunkOptions {
  /** The base URL of the HTTP Event Collector, such as `https://splunk.example.com:8088`. */
  url: string;
  token: string;
  index?: string;
  /** Defaults to `auditeur`. */
  source?: string;
  /** Defaults to `auditeur:entry`. */
  sourcetype?: string;
  /** For tests. Defaults to the global `fetch`. */
  fetch?: typeof fetch;
}

/** Sends each entry as one Splunk HTTP Event Collector event. */
export function splunk(options: SplunkOptions): StorableDestination {
  const url = requireBaseUrl('splunk', 'url', options.url);
  const token = requireText('splunk', 'token', options.token);
  const source = options.source ?? 'auditeur';
  const sourcetype = options.sourcetype ?? 'auditeur:entry';
  const send = defaultFetch(options.fetch);

  const config = { url, token, ...pick(options, ['index', 'source', 'sourcetype']) };

  return storable({ type: 'splunk', config }, async (batch) => {
    const body = batch.entries
      .map((entry) =>
        JSON.stringify({
          time: Number((Date.parse(entry.occurredAt) / 1000).toFixed(3)),
          source,
          sourcetype,
          ...(options.index === undefined ? {} : { index: options.index }),
          event: entry,
          fields: { tenant: batch.tenantId, stream: batch.streamId },
        }),
      )
      .join('\n');
    const response = await send(`${url.replace(/\/$/, '')}/services/collector/event`, {
      method: 'POST',
      headers: { authorization: `Splunk ${token}`, 'content-type': 'application/json' },
      body,
    });

    if (!response.ok) throw await failure('Splunk delivery', response);

    const text = await response.text();
    let code: unknown;

    try {
      code = (JSON.parse(text) as { code?: unknown }).code;
    } catch {
      code = undefined;
    }

    if (code !== 0) throw new Error(`Splunk delivery failed: HEC answered ${text.slice(0, 200)}`);
  });
}
