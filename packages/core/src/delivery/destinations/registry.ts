import { AuditConfigError } from '~/errors.ts';
import { s3Origin } from '~/integrity/anchors/sigv4.ts';
import type { DestinationSpec, StorableDestination } from '~/delivery/types.ts';
import { datadog } from './datadog.ts';
import { otlp } from './otlp.ts';
import { s3 } from './s3.ts';
import { splunk } from './splunk.ts';
import { webhook } from './webhook.ts';
import type { DatadogOptions } from './datadog.ts';
import type { OtlpOptions } from './otlp.ts';
import type { S3Options } from './s3.ts';
import type { SplunkOptions } from './splunk.ts';
import type { WebhookOptions } from './webhook.ts';

/** Builds a built-in destination again from the `spec` it gave when it was made. */
export function destinationFromSpec(spec: DestinationSpec): StorableDestination {
  switch (spec.type) {
    case 'webhook':
      return webhook(spec.config as unknown as WebhookOptions);

    case 's3':
      return s3(spec.config as unknown as S3Options);

    case 'datadog':
      return datadog(spec.config as unknown as DatadogOptions);

    case 'splunk':
      return splunk(spec.config as unknown as SplunkOptions);

    case 'otlp':
      return otlp(spec.config as unknown as OtlpOptions);

    default:
      throw new AuditConfigError(`Unknown destination type "${spec.type}"`);
  }
}

/** The URLs a built-in destination sends to, so a stream's settings can be checked on save. */
export function destinationUrls(spec: DestinationSpec): string[] {
  const { config } = spec;

  switch (spec.type) {
    case 'webhook':
    case 'splunk':
    case 'otlp':
      return [String(config.url)];

    case 's3':
      return [String(config.endpoint ?? s3Origin(String(config.bucket), String(config.region)))];

    case 'datadog':
      return [`https://http-intake.logs.${String(config.site ?? 'datadoghq.com')}`];

    default:
      return [];
  }
}
