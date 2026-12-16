import { afterEach, describe, expect, it, vi } from 'vitest';
import { createInstance } from '~/auditeur.ts';
import { AuditValidationError } from '~/errors.ts';
import { defineEvent } from '~/events/index.ts';
import { memoryAdapter } from '~/memory/adapter.ts';
import { TEST_KEK } from '~/testing/index.ts';
import { destinationFromSpec } from './destinations/registry.ts';
import { isPrivateHost } from './hosts.ts';
import type { StreamsOptions } from './hosts.ts';

const CONTEXT = { tenantId: 'tenant_acme', actor: { type: 'system' as const, name: 'test' } };
const Pinged = defineEvent('probe.pinged', { standalone: true, target: 'probe' });

function hostOf(url: string): string {
  return new URL(url).hostname;
}

describe('isPrivateHost', () => {
  it.each([
    'http://127.0.0.1:8099/',
    'http://127.1/',
    'http://2130706433/',
    'http://0x7f000001/',
    'http://0177.0.0.1/',
    'http://0.0.0.0/',
    'http://10.1.2.3/',
    'http://172.16.0.1/',
    'http://172.31.255.255/',
    'http://192.168.1.1/',
    'http://100.64.0.1/',
    'http://169.254.169.254/latest/meta-data/',
    'http://224.0.0.1/',
    'http://255.255.255.255/',
    'http://[::1]/',
    'http://[::]/',
    'http://[::ffff:127.0.0.1]/',
    'http://[::ffff:169.254.169.254]/',
    'http://[64:ff9b::10.0.0.1]/',
    'http://[2002:a00:1::]/',
    'http://[fd00:ec2::254]/',
    'http://[fe80::1]/',
    'http://[ff02::1]/',
    'http://localhost:3000/',
    'http://LOCALHOST./',
    'http://api.localhost/',
    'http://printer.local/',
    'http://metadata.google.internal/',
    'http://redis:6379/',
  ])('refuses %s', (url) => {
    expect(isPrivateHost(hostOf(url))).toBe(true);
  });

  it.each([
    'https://hooks.example.com/in',
    'https://8.8.8.8/',
    'https://172.32.0.1/',
    'https://100.128.0.1/',
    'https://[2606:4700::1111]/',
    'https://[::ffff:8.8.8.8]/',
    'https://http-intake.logs.datadoghq.eu/',
  ])('allows %s', (url) => {
    expect(isPrivateHost(hostOf(url))).toBe(false);
  });
});

describe('stream hosts', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function setup(streams: StreamsOptions = {}) {
    return createInstance(
      { database: memoryAdapter(), events: { Pinged }, keys: { kek: TEST_KEK }, streams },
      true,
    );
  }

  const local = destinationFromSpec({
    type: 'webhook',
    config: { url: 'http://127.0.0.1:8099/hook', secret: 's' },
  });

  it('refuses to save a stream that sends to a private address', async () => {
    const audit = setup();

    await expect(
      audit.context.run(CONTEXT, () => audit.streams.create({ destination: local })),
    ).rejects.toThrow(
      new AuditValidationError(
        'Log streams may not send to 127.0.0.1: it is a local or private address',
      ),
    );

    const metadata = destinationFromSpec({
      type: 'otlp',
      config: { url: 'http://169.254.169.254/v1/logs' },
    });

    await expect(
      audit.context.run(CONTEXT, () => audit.streams.create({ destination: metadata })),
    ).rejects.toThrow(AuditValidationError);
    expect(await audit.context.run(CONTEXT, () => audit.streams.list())).toEqual([]);
  });

  it('refuses it when sending too, such as for a stream saved before allowPrivateHosts was turned off', async () => {
    const database = memoryAdapter();
    const before = createInstance(
      {
        database,
        events: { Pinged },
        keys: { kek: TEST_KEK },
        streams: { allowPrivateHosts: true },
      },
      true,
    );
    const { streamId } = await before.context.run(CONTEXT, () =>
      before.streams.create({ destination: local }),
    );
    const sent = vi.fn(async () => new Response(null, { status: 200 }));

    vi.stubGlobal('fetch', sent);

    await expect(
      before.context.run(CONTEXT, () => before.streams.test({ streamId })),
    ).resolves.toEqual({ ok: true });
    expect(sent).toHaveBeenCalledOnce();

    const after = createInstance({ database, events: { Pinged }, keys: { kek: TEST_KEK } }, true);

    await expect(
      after.context.run(CONTEXT, () => after.streams.test({ streamId })),
    ).resolves.toEqual({
      ok: false,
      error: 'Log streams may not send to 127.0.0.1: it is a local or private address',
    });
    expect(sent).toHaveBeenCalledOnce();
  });

  it("runs the app's checkUrl on save and on each send", async () => {
    const checked: string[] = [];
    let allow = true;
    const audit = setup({
      checkUrl: (url) => {
        checked.push(url.href);

        return allow;
      },
    });
    const remote = destinationFromSpec({
      type: 'webhook',
      config: { url: 'https://hooks.example.com/in', secret: 's' },
    });
    const { streamId } = await audit.context.run(CONTEXT, () =>
      audit.streams.create({ destination: remote }),
    );

    vi.stubGlobal('fetch', async () => new Response(null, { status: 200 }));
    allow = false;

    await expect(
      audit.context.run(CONTEXT, () => audit.streams.test({ streamId })),
    ).resolves.toEqual({
      ok: false,
      error: "Log streams may not send to hooks.example.com: the app's checkUrl refused it",
    });
    expect(checked).toEqual(['https://hooks.example.com/in', 'https://hooks.example.com/in']);
    await expect(
      audit.context.run(CONTEXT, () => audit.streams.update({ streamId, destination: remote })),
    ).rejects.toThrow(/checkUrl refused it/);
  });
});
