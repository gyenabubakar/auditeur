/** One setting of a destination, as a form field. Its label is in the root's `translation`. */
export interface DestinationField {
  name: string;
  /** A secret is never shown again: the server does not send it back. */
  kind: 'url' | 'text' | 'secret';
  required: boolean;
  placeholder?: string;
}

/**
 * The settings of each built-in destination type. `shadcn-svelte add` copies this file into
 * the app: add the app's own destination types here, with the type name the server knows, and
 * their labels to the translation's `streams.destinations`.
 */
export const destinations = {
  webhook: [
    { name: 'url', kind: 'url', required: true, placeholder: 'https://' },
    { name: 'secret', kind: 'secret', required: true },
  ],
  datadog: [
    { name: 'apiKey', kind: 'secret', required: true },
    { name: 'site', kind: 'text', required: false, placeholder: 'datadoghq.com' },
  ],
  splunk: [
    { name: 'url', kind: 'url', required: true },
    { name: 'token', kind: 'secret', required: true },
    { name: 'index', kind: 'text', required: false },
  ],
  s3: [
    { name: 'bucket', kind: 'text', required: true },
    { name: 'region', kind: 'text', required: true, placeholder: 'eu-west-1' },
    { name: 'accessKeyId', kind: 'secret', required: true },
    { name: 'secretAccessKey', kind: 'secret', required: true },
    { name: 'prefix', kind: 'text', required: false, placeholder: 'auditeur/' },
  ],
  otlp: [
    { name: 'url', kind: 'url', required: true, placeholder: 'http://collector:4318/v1/logs' },
  ],
} satisfies Record<string, DestinationField[]>;

/** A destination type the form can offer: one named above, yours included once you add it. */
export type DestinationType = keyof typeof destinations;
