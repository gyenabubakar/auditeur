import { AuditConfigError } from '~/errors.ts';
import type { DeliveryBatch, DestinationSpec, StorableDestination } from '~/delivery/types.ts';

export function requireText(destination: string, option: string, value: unknown): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new AuditConfigError(`${destination}: \`${option}\` is required`);
  }

  return value;
}

export function requireUrl(destination: string, option: string, value: unknown): string {
  const text = requireText(destination, option, value).trim();

  let url: URL;

  try {
    url = new URL(text);
  } catch {
    throw new AuditConfigError(`${destination}: \`${option}\` is not a valid URL`);
  }

  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new AuditConfigError(`${destination}: \`${option}\` must be an http or https URL`);
  }

  if (url.username !== '' || url.password !== '') {
    throw new AuditConfigError(`${destination}: \`${option}\` must not hold a user or password`);
  }

  return text;
}

/** A URL that a path is added to, so it can't hold a query or fragment. */
export function requireBaseUrl(destination: string, option: string, value: unknown): string {
  const text = requireUrl(destination, option, value);
  const url = new URL(text);

  if (url.search !== '' || url.hash !== '') {
    throw new AuditConfigError(`${destination}: \`${option}\` must not hold a query or fragment`);
  }

  return text;
}

const HOSTNAME = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/i;

/** A bare host name, such as `datadoghq.eu`: no scheme, port, path or user. */
export function requireHostname(destination: string, option: string, value: unknown): string {
  const text = requireText(destination, option, value);

  if (!HOSTNAME.test(text)) {
    throw new AuditConfigError(
      `${destination}: \`${option}\` must be a host name, such as datadoghq.eu`,
    );
  }

  return text;
}

/** A destination that never answers would hold up every stream after it in the run. */
const SEND_TIMEOUT_MS = 30_000;

/**
 * `fetch`, giving up after 30 s. Redirects are not followed: the host check only sees the first
 * URL, and a redirect could point anywhere.
 */
export function defaultFetch(custom: typeof fetch | undefined): typeof fetch {
  const send = custom ?? globalThis.fetch.bind(globalThis);

  return (input, init) =>
    send(input, { signal: AbortSignal.timeout(SEND_TIMEOUT_MS), redirect: 'manual', ...init });
}

/** An error with the HTTP status and the start of the body. It never holds request data. */
export async function failure(what: string, response: Response): Promise<Error> {
  const text = await response.text().catch(() => '');
  const body = text.slice(0, 200);
  const redirect =
    response.status >= 300 && response.status < 400 ? ' (redirects are not followed)' : '';

  return new Error(
    `${what} failed with HTTP ${response.status}${redirect}${body === '' ? '' : `: ${body}`}`,
  );
}

export async function expectOk(what: string, response: Response): Promise<void> {
  if (!response.ok) throw await failure(what, response);
}

export function storable(
  spec: DestinationSpec,
  send: (batch: DeliveryBatch) => Promise<void>,
): StorableDestination {
  return { type: spec.type, spec, send };
}

/** The options that are set, as JSON-safe config. */
export function pick(options: object, names: readonly string[]): Record<string, unknown> {
  const config: Record<string, unknown> = {};
  const source = options as Record<string, unknown>;

  for (const name of names) {
    if (source[name] !== undefined) config[name] = source[name];
  }

  return config;
}
