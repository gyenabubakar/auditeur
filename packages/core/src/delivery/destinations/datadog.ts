import { utf8 } from '~/encoding.ts';
import { AuditConfigError } from '~/errors.ts';
import type { StorableDestination } from '~/delivery/types.ts';
import { defaultFetch, expectOk, pick, requireHostname, requireText, storable } from './shared.ts';

export interface DatadogOptions {
  apiKey: string;
  /** Defaults to `datadoghq.com`. */
  site?: string;
  /** Defaults to `auditeur`. */
  service?: string;
  /** Defaults to `auditeur`. */
  source?: string;
  /** Added to every log's tags. */
  tags?: string[];
  /** For tests. Defaults to the global `fetch`. */
  fetch?: typeof fetch;
}

/** Datadog's own domains: any other host could be one that resolves to a private address. */
const DATADOG_SITE = /(^|\.)(datadoghq\.com|datadoghq\.eu|ddog-gov\.com)$/i;

/** Datadog's limits for one logs request. */
const MAX_ITEMS = 1000;
const MAX_BYTES = 5_000_000;

/** Sends each entry as one Datadog log. Big batches are split to fit Datadog's limits. */
export function datadog(options: DatadogOptions): StorableDestination {
  const apiKey = requireText('datadog', 'apiKey', options.apiKey);
  const site = requireHostname('datadog', 'site', options.site ?? 'datadoghq.com');

  if (!DATADOG_SITE.test(site)) {
    throw new AuditConfigError('datadog: `site` must be a Datadog site, such as datadoghq.eu');
  }

  const service = options.service ?? 'auditeur';
  const source = options.source ?? 'auditeur';
  const send = defaultFetch(options.fetch);

  const config = { apiKey, ...pick(options, ['site', 'service', 'source', 'tags']) };

  return storable({ type: 'datadog', config }, async (batch) => {
    const items = batch.entries.map((entry) =>
      JSON.stringify({
        ddsource: source,
        service,
        ddtags: [
          `tenant:${batch.tenantId}`,
          `stream:${batch.streamId}`,
          `action:${entry.action}`,
          ...(options.tags ?? []),
        ].join(','),
        message: JSON.stringify(entry),
      }),
    );
    const requests: string[][] = [];
    let current: string[] = [];
    let bytes = 2;

    for (const item of items) {
      const size = utf8(item).length + 1;

      if (current.length > 0 && (current.length >= MAX_ITEMS || bytes + size > MAX_BYTES)) {
        requests.push(current);
        current = [];
        bytes = 2;
      }

      current.push(item);
      bytes += size;
    }

    if (current.length > 0) requests.push(current);

    for (const part of requests) {
      const response = await send(`https://http-intake.logs.${site}/api/v2/logs`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'dd-api-key': apiKey },
        body: `[${part.join(',')}]`,
      });

      await expectOk('Datadog delivery', response);
    }
  });
}
