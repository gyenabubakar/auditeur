import { AuditValidationError } from '~/errors.ts';

export interface StreamsOptions {
  /**
   * Lets streams send to localhost and private networks, such as a collector in the same VPC.
   * Off by default: tenant admins choose where their streams send, and a private address would
   * let them reach your internal services.
   */
  allowPrivateHosts?: boolean;
  /**
   * Your own check of every URL a stream sends to, run after the built-in one. Return `false`
   * to refuse it. The built-in check only sees the URL, so a DNS name that resolves to a private
   * address passes it: on Node, resolve the name here and refuse private addresses.
   */
  checkUrl?: (url: URL) => boolean | Promise<boolean>;
}

/** Dotted IPv4. The URL parser has already turned forms such as `2130706433` or `0x7f.1` into it. */
function ipv4(host: string): number[] | null {
  const parts = host.split('.');

  if (parts.length !== 4 || !parts.every((part) => /^\d{1,3}$/.test(part))) return null;

  return parts.map(Number);
}

function hexGroups(text: string | undefined): number[] {
  if (text === undefined || text === '') return [];

  return text.split(':').map((group) => parseInt(group, 16));
}

/** The eight groups of a `[…]` IPv6 host, as the URL parser writes it. */
function ipv6(host: string): number[] | null {
  if (!host.startsWith('[')) return null;

  const [head, tail] = host.slice(1, -1).split('::');
  const left = hexGroups(head);

  if (tail === undefined) return left;

  const right = hexGroups(tail);

  return [...left, ...Array<number>(8 - left.length - right.length).fill(0), ...right];
}

function privateV4(octets: number[]): boolean {
  const [a = 0, b = 0, c = 0] = octets;

  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 0 && c === 0) ||
    (a === 198 && (b === 18 || b === 19))
  );
}

/** The IPv4 address held in two IPv6 groups. */
function privateEmbedded(high: number, low: number): boolean {
  return privateV4([high >> 8, high & 255, low >> 8, low & 255]);
}

function privateV6(groups: number[]): boolean {
  const [g0 = 0, g1 = 0, g2 = 0, , , g5 = 0, g6 = 0, g7 = 0] = groups;

  // ::, ::1, IPv4-mapped (::ffff:a.b.c.d) and IPv4-compatible (::a.b.c.d).
  if (groups.slice(0, 5).every((group) => group === 0) && (g5 === 0 || g5 === 0xffff)) {
    return privateEmbedded(g6, g7);
  }

  // NAT64 (64:ff9b::a.b.c.d).
  if (g0 === 0x64 && g1 === 0xff9b && groups.slice(2, 6).every((group) => group === 0)) {
    return privateEmbedded(g6, g7);
  }

  // 6to4 (2002:aabb:ccdd::).
  if (g0 === 0x2002) return privateEmbedded(g1, g2);

  return (
    (g0 & 0xfe00) === 0xfc00 || // unique local
    (g0 & 0xffc0) === 0xfe80 || // link-local
    (g0 & 0xffc0) === 0xfec0 || // site-local
    (g0 & 0xff00) === 0xff00 // multicast
  );
}

/** True for a URL host that is local or private by its text alone. DNS names are not resolved. */
export function isPrivateHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, '');
  const v6 = ipv6(host);

  if (v6 !== null) return privateV6(v6);

  const v4 = ipv4(host);

  if (v4 !== null) return privateV4(v4);

  return (
    !host.includes('.') ||
    host === 'localhost' ||
    ['.localhost', '.local', '.internal', '.home.arpa'].some((suffix) => host.endsWith(suffix))
  );
}

/** Throws when streams may not send to this URL. */
export async function checkStreamUrl(options: StreamsOptions, url: URL): Promise<void> {
  if (options.allowPrivateHosts !== true && isPrivateHost(url.hostname)) {
    throw new AuditValidationError(
      `Log streams may not send to ${url.hostname}: it is a local or private address`,
    );
  }

  if (options.checkUrl !== undefined && !(await options.checkUrl(url))) {
    throw new AuditValidationError(
      `Log streams may not send to ${url.hostname}: the app's checkUrl refused it`,
    );
  }
}

/** `fetch` that checks each URL first. */
export function checkedFetch(options: StreamsOptions): typeof fetch {
  return async (input, init) => {
    await checkStreamUrl(options, new URL(input instanceof Request ? input.url : input));

    return globalThis.fetch(input, init);
  };
}
