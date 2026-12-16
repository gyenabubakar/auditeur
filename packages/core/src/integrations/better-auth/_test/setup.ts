import { betterAuth } from 'better-auth';
import { memoryAdapter as betterAuthMemory } from 'better-auth/adapters/memory';
import type { BetterAuthOptions, BetterAuthPlugin } from 'better-auth';
import { createInstance } from '~/auditeur.ts';
import { auditeur, betterAuthEvents } from '~/integrations/better-auth/index.ts';
import { memoryAdapter } from '~/memory/adapter.ts';
import { keepWriter, writerOf } from '~/named-methods.ts';
import { TEST_KEK } from '~/testing/index.ts';
import type { TenantRequest } from '~/integrations/better-auth/index.ts';
import type { Authorize } from '~/query/index.ts';
import type { AuditEntry } from '~/types.ts';

export const TENANT = 'tenant_acme';
export const ORIGIN = 'http://localhost:3000';
export const HEADERS = {
  'user-agent': 'Firefox/140',
  'x-forwarded-for': '203.0.113.9',
  origin: ORIGIN,
};

export interface SetupOptions {
  /** better-auth plugins listed before `auditeur()`. */
  plugins?: BetterAuthPlugin[];
  /** The whole plugin list, to test the order: gets the `auditeur()` plugin. */
  order?: (plugin: BetterAuthPlugin) => BetterAuthPlugin[];
  /** Events for the Auditeur instance. Defaults to `betterAuthEvents(plugins)`. */
  events?: ReturnType<typeof betterAuthEvents>;
  tenantId?: (request: TenantRequest) => string;
  options?: Partial<BetterAuthOptions>;
  authorize?: Authorize;
}

/** better-auth over its memory adapter, with the `auditeur()` plugin writing to a memory instance. */
export function setup(options: SetupOptions = {}) {
  const database = memoryAdapter();
  const plugins = options.plugins ?? [];
  const instance = createInstance(
    {
      database,
      events: options.events ?? betterAuthEvents(plugins),
      keys: { kek: TEST_KEK },
      ...(options.authorize === undefined ? {} : { authorize: options.authorize }),
    },
    true,
  );
  const written: AuditEntry[] = [];
  const tenants: TenantRequest[] = [];

  let failing = false;
  const writer = writerOf(instance);
  const audit = { ...instance };

  keepWriter(audit, {
    ...writer,
    async log(event, input) {
      if (failing) throw new Error('The audit database is down');

      const entry = await writer.log(event, input);

      written.push(entry);

      return entry;
    },
  });

  const plugin = auditeur({
    audit,
    tenantId: (request) => {
      tenants.push(request);

      return options.tenantId?.(request) ?? TENANT;
    },
    transaction: (write) => database.transaction(write),
  });

  const auth = betterAuth({
    database: betterAuthMemory({
      user: [],
      session: [],
      account: [],
      verification: [],
      twoFactor: [],
      organization: [],
      member: [],
      invitation: [],
      team: [],
      teamMember: [],
      organizationRole: [],
      passkey: [],
      apikey: [],
      ssoProvider: [],
    }),
    secret: 'a-test-secret-that-is-long-enough-1234',
    baseURL: ORIGIN,
    emailAndPassword: { enabled: true },
    ...options.options,
    plugins: options.order?.(plugin) ?? [...plugins, plugin],
  });

  /** Signs a user up, and returns the headers of their signed-in browser. */
  async function signUp(name: string, email = `${name.toLowerCase()}@example.com`) {
    const result = await auth.api.signUpEmail({
      body: { email, password: 'correct-horse-1', name },
      headers: new Headers(HEADERS),
      returnHeaders: true,
    });

    return {
      user: { id: result.response.user.id, email, name },
      headers: new Headers({ ...HEADERS, cookie: cookiesOf(result.headers) }),
    };
  }

  /** A plugin's endpoint: `auth.api` is typed without the plugins the test picked. */
  function call<T = unknown>(name: string, input: object): Promise<T> {
    return (auth.api as unknown as Record<string, (input: object) => Promise<T>>)[name]!(input);
  }

  return {
    auth,
    call,
    instance,
    written,
    tenants,
    signUp,
    /** From now on, every audit write the plugin makes throws, as when the database is down. */
    failWrites(on = true) {
      failing = on;
    },
    /** The actions written so far, and forgets them. */
    take(): AuditEntry[] {
      return written.splice(0);
    },
  };
}

export function cookiesOf(headers: Headers): string {
  return headers
    .getSetCookie()
    .map((cookie) => cookie.split(';')[0]!)
    .filter((cookie) => !cookie.endsWith('='))
    .join('; ');
}

/** The cookies of `headers`, updated with the ones a response set. */
export function withCookies(headers: Headers, response: Headers): Headers {
  const jar = new Map(
    (headers.get('cookie') ?? '')
      .split('; ')
      .filter(Boolean)
      .map((pair) => [pair.split('=')[0]!, pair] as const),
  );

  for (const cookie of response.getSetCookie()) {
    const pair = cookie.split(';')[0]!;
    const [name, value] = [pair.split('=')[0]!, pair.slice(pair.indexOf('=') + 1)];

    if (value === '') jar.delete(name);
    else jar.set(name, pair);
  }

  return new Headers({ ...Object.fromEntries(headers), cookie: [...jar.values()].join('; ') });
}

/** RFC 6238 with better-auth's defaults: SHA-1, 6 digits, 30 seconds. */
export async function totp(uri: string): Promise<string> {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const bits = [...new URL(uri).searchParams.get('secret')!]
    .map((char) => alphabet.indexOf(char).toString(2).padStart(5, '0'))
    .join('');
  const secret = new Uint8Array(bits.match(/.{8}/g)!.map((byte) => parseInt(byte, 2)));
  const counter = new DataView(new ArrayBuffer(8));

  counter.setBigUint64(0, BigInt(Math.floor(Date.now() / 30_000)));

  const key = await crypto.subtle.importKey('raw', secret, { name: 'HMAC', hash: 'SHA-1' }, false, [
    'sign',
  ]);
  const hash = new DataView(await crypto.subtle.sign('HMAC', key, counter));
  const offset = hash.getUint8(hash.byteLength - 1) & 15;

  return String((hash.getUint32(offset) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}
