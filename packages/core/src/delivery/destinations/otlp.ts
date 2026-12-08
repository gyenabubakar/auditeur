import type { StorableDestination } from '~/delivery/types.ts';
import type { AuditEntryView } from '~/query/view.ts';
import { defaultFetch, expectOk, pick, requireUrl, storable } from './shared.ts';

export interface OtlpOptions {
  /** The full OTLP/HTTP logs endpoint, such as `http://collector:4318/v1/logs`. */
  url: string;
  headers?: Record<string, string>;
  /** Defaults to `auditeur`. */
  serviceName?: string;
  /** For tests. Defaults to the global `fetch`. */
  fetch?: typeof fetch;
}

interface Attribute {
  key: string;
  value: { stringValue: string } | { intValue: string };
}

function nanos(iso: string): string {
  return (BigInt(Date.parse(iso)) * 1_000_000n).toString();
}

function text(key: string, value: string): Attribute {
  return { key, value: { stringValue: value } };
}

function logRecord(tenantId: string, streamId: string, entry: AuditEntryView): object {
  const denied = entry.outcome === 'denied';
  const attributes: Attribute[] = [
    text('auditeur.tenant_id', tenantId),
    text('auditeur.stream_id', streamId),
    text('auditeur.action', entry.action),
    text('auditeur.entry_id', entry.id),
  ];

  if (entry.seal !== null) {
    attributes.push({ key: 'auditeur.sequence', value: { intValue: String(entry.seal.sequence) } });
  }

  return {
    timeUnixNano: nanos(entry.occurredAt),
    observedTimeUnixNano: nanos(entry.recordedAt),
    severityNumber: denied ? 13 : 9,
    severityText: denied ? 'WARN' : 'INFO',
    body: { stringValue: JSON.stringify(entry) },
    attributes,
  };
}

/** Sends each entry as one OpenTelemetry log record over OTLP/HTTP with JSON. */
export function otlp(options: OtlpOptions): StorableDestination {
  const url = requireUrl('otlp', 'url', options.url);
  const serviceName = options.serviceName ?? 'auditeur';
  const send = defaultFetch(options.fetch);
  const config = { url, ...pick(options, ['headers', 'serviceName']) };

  return storable({ type: 'otlp', config }, async (batch) => {
    const body = JSON.stringify({
      resourceLogs: [
        {
          resource: { attributes: [text('service.name', serviceName)] },
          scopeLogs: [
            {
              scope: { name: 'auditeur' },
              logRecords: batch.entries.map((entry) =>
                logRecord(batch.tenantId, batch.streamId, entry),
              ),
            },
          ],
        },
      ],
    });
    const response = await send(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...options.headers },
      body,
    });

    await expectOk('OTLP delivery', response);
  });
}
