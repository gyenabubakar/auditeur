import { describe, expect, it } from 'vitest';
import { batchOf as batch, viewEntry as entry } from '~/_test/batch.ts';
import { AuditConfigError } from '~/errors.ts';
import { s3Anchor } from '~/integrity/anchors/s3.ts';
import type { StorableDestination } from '~/delivery/types.ts';
import type { AuditEntryView } from '~/query/view.ts';
import { datadog } from './datadog.ts';
import { otlp } from './otlp.ts';
import { destinationFromSpec, destinationUrls } from './registry.ts';
import { s3 } from './s3.ts';
import { splunk } from './splunk.ts';
import { verifyWebhookSignature, webhook } from './webhook.ts';

const S3_KEYS = { accessKeyId: 'a', secretAccessKey: 's' };

interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string;
}

function recorder(status = 200, answer = ''): { calls: Call[]; fetch: typeof fetch } {
  const calls: Call[] = [];

  async function fake(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    const body = init?.body;

    calls.push({
      url: String(input),
      method: init?.method ?? 'GET',
      headers: Object.fromEntries(
        Object.entries((init?.headers ?? {}) as Record<string, string>).map((pair) => [
          pair[0].toLowerCase(),
          pair[1],
        ]),
      ),
      body: typeof body === 'string' ? body : new TextDecoder().decode(body as Uint8Array),
    });

    return new Response(answer, { status });
  }

  return { calls, fetch: fake };
}

const secret = 'whsec_test';

describe('webhook', () => {
  it('posts the batch as signed JSON', async () => {
    const { calls, fetch } = recorder();

    await webhook({
      url: 'https://hooks.example.com/in',
      secret,
      headers: { 'x-a': 'b' },
      fetch,
    }).send(batch());

    const call = calls[0]!;
    const body = JSON.parse(call.body) as Record<string, unknown>;

    expect(call.url).toBe('https://hooks.example.com/in');
    expect(call.method).toBe('POST');
    expect(call.headers['content-type']).toBe('application/json');
    expect(call.headers['x-a']).toBe('b');
    expect(Object.keys(body)).toEqual([
      'tenantId',
      'streamId',
      'fromSequence',
      'toSequence',
      'checkpoint',
      'entries',
    ]);

    expect(body.entries).toHaveLength(2);
    expect(
      await verifyWebhookSignature({
        secret,
        header: call.headers['x-auditeur-signature']!,
        body: call.body,
      }),
    ).toBe(true);
  });

  it('rejects a tampered body, a wrong secret and a stale timestamp', async () => {
    const { calls, fetch } = recorder();

    await webhook({ url: 'https://hooks.example.com/in', secret, fetch }).send(batch());

    const { body } = calls[0]!;
    const header = calls[0]!.headers['x-auditeur-signature']!;
    const later = new Date(Date.now() + 301_000);

    expect(await verifyWebhookSignature({ secret, header, body: `${body} ` })).toBe(false);
    expect(await verifyWebhookSignature({ secret: 'other', header, body })).toBe(false);
    expect(await verifyWebhookSignature({ secret, header, body, now: later })).toBe(false);
    expect(
      await verifyWebhookSignature({ secret, header, body, now: later, toleranceSeconds: 600 }),
    ).toBe(true);
    expect(await verifyWebhookSignature({ secret, header: 'garbage', body })).toBe(false);
  });

  it('fails closed on a bad tolerance or an invalid now', async () => {
    const { calls, fetch } = recorder();

    await webhook({ url: 'https://hooks.example.com/in', secret, fetch }).send(batch());

    const { body } = calls[0]!;
    const header = calls[0]!.headers['x-auditeur-signature']!;

    for (const toleranceSeconds of [NaN, -1, Infinity]) {
      expect(await verifyWebhookSignature({ secret, header, body, toleranceSeconds })).toBe(false);
    }

    expect(await verifyWebhookSignature({ secret, header, body, now: new Date(NaN) })).toBe(false);
  });

  it('throws on a failed post, with the status and a short body', async () => {
    const { fetch } = recorder(500, 'x'.repeat(500));
    const error = await webhook({ url: 'https://hooks.example.com/in', secret, fetch })
      .send(batch())
      .catch((caught: Error) => caught);

    expect((error as Error).message).toMatch(/HTTP 500/);
    expect((error as Error).message.length).toBeLessThan(260);
    expect((error as Error).message).not.toContain(secret);
  });

  it('gives up on a destination that never answers', async () => {
    let signal: AbortSignal | undefined;

    await webhook({
      url: 'https://x.example.com',
      secret,
      fetch: async (_input, init) => {
        signal = init?.signal ?? undefined;

        return new Response('');
      },
    }).send(batch());

    expect(signal).toBeInstanceOf(AbortSignal);
  });

  it('needs a url and a secret', () => {
    expect(() => webhook({ url: '', secret })).toThrow(AuditConfigError);
    expect(() => webhook({ url: 'https://x.example.com', secret: '' })).toThrow(AuditConfigError);
  });

  it('refuses a url that is not http or https, or that holds a user', () => {
    expect(() => webhook({ url: 'file:///etc/passwd', secret })).toThrow(/http or https/);
    expect(() => webhook({ url: 'https://a:b@x.example.com', secret })).toThrow(/user/);
    expect(() => s3({ ...S3_KEYS, bucket: 'logs', region: 'auto', endpoint: 'ftp://x' })).toThrow(
      /http or https/,
    );
    expect(() => datadog({ apiKey: 'k', site: 'x@evil.example/' })).toThrow(/host name/);
    expect(() => datadog({ apiKey: 'k', site: 'datadoghq.eu' })).not.toThrow();
  });

  it('refuses an S3 bucket, region or prefix that would send elsewhere', () => {
    const place = { ...S3_KEYS, bucket: 'logs', region: 'eu-west-1' };

    expect(() => s3({ ...place, bucket: 'evil.example#' })).toThrow(/bucket/);
    expect(() => s3({ ...place, region: 'x.evil.example/' })).toThrow(/region/);
    expect(() => s3({ ...place, prefix: '../x/' })).toThrow(/prefix/);
    expect(() => s3({ ...place, prefix: '/x/' })).toThrow(/prefix/);
    expect(() => s3({ ...place, prefix: 'audit/2026/' })).not.toThrow();

    expect(() =>
      s3Anchor({ ...place, bucket: 'evil.example#', fetch: async () => new Response() }),
    ).toThrow(/bucket/);
  });

  it('only takes Datadog sites, since another host could resolve to a private address', () => {
    expect(() => datadog({ apiKey: 'k', site: 'localtest.me' })).toThrow(/Datadog site/);
    expect(() => datadog({ apiKey: 'k', site: 'evildatadoghq.com' })).toThrow(/Datadog site/);

    for (const site of ['us5.datadoghq.com', 'ap1.datadoghq.com', 'ddog-gov.com']) {
      expect(() => datadog({ apiKey: 'k', site })).not.toThrow();
    }
  });

  it('does not follow redirects, and says so', async () => {
    let redirect: RequestRedirect | undefined;
    const sent = webhook({
      url: 'https://hooks.example.com/in',
      secret,
      fetch: async (_input, init) => {
        redirect = init?.redirect;

        return new Response(null, { status: 302, headers: { location: 'http://127.0.0.1/' } });
      },
    }).send(batch());

    await expect(sent).rejects.toThrow(
      'Webhook delivery failed with HTTP 302 (redirects are not followed)',
    );
    expect(redirect).toBe('manual');
  });
});

describe('s3', () => {
  const options = {
    bucket: 'logs',
    region: 'eu-west-1',
    accessKeyId: 'AKIDEXAMPLE',
    secretAccessKey: 'secret-key',
  };

  it('puts one NDJSON object under a dated key', async () => {
    const { calls, fetch } = recorder();

    await s3({ ...options, fetch }).send(batch());

    const call = calls[0]!;
    const lines = call.body.split('\n');

    expect(call.method).toBe('PUT');
    expect(call.url).toBe(
      'https://logs.s3.eu-west-1.amazonaws.com/auditeur/tenant_acme/siem/2026/03/01/' +
        '00000000000000000001-00000000000000000002.ndjson',
    );
    expect(call.headers.authorization).toMatch(/^AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE\//);
    expect(call.headers['x-amz-object-lock-mode']).toBeUndefined();
    expect(lines).toHaveLength(3);

    expect(lines[2]).toBe('');
    expect((JSON.parse(lines[1]!) as AuditEntryView).id).toBe('ae_2');
  });

  it('uses path-style urls with an endpoint, and a custom prefix', async () => {
    const { calls, fetch } = recorder();

    await s3({ ...options, endpoint: 'http://localhost:9000/', prefix: 'x/', fetch }).send(batch());

    expect(calls[0]!.url).toMatch(
      /^http:\/\/localhost:9000\/logs\/x\/tenant_acme\/siem\/2026\/03\/01\//,
    );
  });

  it('keeps the tenant and stream IDs each in one key segment', async () => {
    const { calls, fetch } = recorder();
    const destination = s3({ ...options, fetch });

    await destination.send({ ...batch(), tenantId: 'acme/..', streamId: 'a/../../evil' });

    expect(calls[0]!.url).toMatch(
      /^https:\/\/logs\.s3\.eu-west-1\.amazonaws\.com\/auditeur\/acme%252F\.\.\/a%252F\.\.%252F\.\.%252Fevil\/2026\//,
    );

    await expect(destination.send({ ...batch(), tenantId: '..' })).rejects.toThrow(/\.\./);
    await expect(destination.send({ ...batch(), streamId: '.' })).rejects.toThrow(/"\."/);
  });

  it('adds Object Lock compliance headers with lockDays', async () => {
    const { calls, fetch } = recorder();
    const before = Date.now();

    await s3({ ...options, lockDays: 30, fetch }).send(batch());

    const headers = calls[0]!.headers;
    const until = Date.parse(headers['x-amz-object-lock-retain-until-date']!);

    expect(headers['x-amz-object-lock-mode']).toBe('COMPLIANCE');
    expect(headers['x-amz-checksum-sha256']).toMatch(/^[A-Za-z0-9+/]{43}=$/);
    expect(headers['x-amz-sdk-checksum-algorithm']).toBe('SHA256');
    expect(until).toBeGreaterThanOrEqual(before + 30 * 86_400_000);
  });

  it('throws on a failed put, and needs its credentials', async () => {
    const { fetch } = recorder(403, '<Error><Code>AccessDenied</Code></Error>');

    await expect(s3({ ...options, fetch }).send(batch())).rejects.toThrow(/HTTP 403/);
    expect(() => s3({ ...options, accessKeyId: '' })).toThrow(AuditConfigError);
  });
});

describe('datadog', () => {
  it('posts one log per entry', async () => {
    const { calls, fetch } = recorder(202);

    await datadog({ apiKey: 'dd-key', tags: ['env:prod'], fetch }).send(batch());

    const call = calls[0]!;
    const items = JSON.parse(call.body) as Record<string, string>[];

    expect(call.url).toBe('https://http-intake.logs.datadoghq.com/api/v2/logs');
    expect(call.method).toBe('POST');
    expect(call.headers['dd-api-key']).toBe('dd-key');
    expect(items).toHaveLength(2);
    expect(items[0]).toEqual({
      ddsource: 'auditeur',
      service: 'auditeur',
      ddtags: 'tenant:tenant_acme,stream:siem,action:invoice.updated,env:prod',
      message: JSON.stringify(entry(1)),
    });
  });

  it('uses the site given', async () => {
    const { calls, fetch } = recorder(202);

    await datadog({ apiKey: 'k', site: 'datadoghq.eu', fetch }).send(batch(1));

    expect(calls[0]!.url).toBe('https://http-intake.logs.datadoghq.eu/api/v2/logs');
  });

  it('splits 1500 entries into two requests', async () => {
    const { calls, fetch } = recorder(202);

    await datadog({ apiKey: 'k', fetch }).send(batch(1500));

    expect(calls.map((call) => (JSON.parse(call.body) as unknown[]).length)).toEqual([1000, 500]);
  });

  it('splits by size', async () => {
    const { calls, fetch } = recorder(202);
    const big = batch(3);

    for (const item of big.entries) item.metadata = { blob: 'x'.repeat(2_000_000) };

    await datadog({ apiKey: 'k', fetch }).send(big);

    expect(calls).toHaveLength(2);
    expect(calls.every((call) => call.body.length < 5_000_000)).toBe(true);
  });

  it('throws on a failure, and needs an api key', async () => {
    const { fetch } = recorder(500);

    await expect(datadog({ apiKey: 'k', fetch }).send(batch())).rejects.toThrow(/HTTP 500/);
    expect(() => datadog({ apiKey: '' })).toThrow(AuditConfigError);
  });
});

describe('splunk', () => {
  const ok = JSON.stringify({ text: 'Success', code: 0 });

  it('trims the URL and refuses a query or fragment', () => {
    const trimmed = splunk({ url: ' https://h:8088 ', token: 't' });

    expect(trimmed.spec.config.url).toBe('https://h:8088');
    expect(() => splunk({ url: 'https://h:8088/?q=1', token: 't' })).toThrow(/query or fragment/);
    expect(() => splunk({ url: 'https://h:8088/#x', token: 't' })).toThrow(/query or fragment/);
  });

  it('refuses a query only where a path is added to the URL', () => {
    const place = { ...S3_KEYS, bucket: 'logs', region: 'auto' };

    expect(s3({ ...place, endpoint: ' https://s3.example ' }).spec.config.endpoint).toBe(
      'https://s3.example',
    );
    expect(() => s3({ ...place, endpoint: 'https://s3.example/?q=1' })).toThrow(
      /query or fragment/,
    );
    expect(webhook({ url: 'https://h/invoke?sig=1', secret: 's' }).spec.config.url).toBe(
      'https://h/invoke?sig=1',
    );
    expect(otlp({ url: 'https://h/v1/logs?key=1' }).spec.config.url).toBe(
      'https://h/v1/logs?key=1',
    );
  });

  it('posts one event per entry, newline separated', async () => {
    const { calls, fetch } = recorder(200, ok);

    await splunk({
      url: 'https://splunk.example.com:8088/',
      token: 'tok',
      index: 'audit',
      fetch,
    }).send(batch());

    const call = calls[0]!;
    const events = call.body.split('\n').map((line) => JSON.parse(line) as Record<string, unknown>);

    expect(call.url).toBe('https://splunk.example.com:8088/services/collector/event');
    expect(call.headers.authorization).toBe('Splunk tok');
    expect(events).toHaveLength(2);
    expect(events[0]).toEqual({
      time: 1772360430.123,
      source: 'auditeur',
      sourcetype: 'auditeur:entry',
      index: 'audit',
      event: JSON.parse(JSON.stringify(entry(1))),
      fields: { tenant: 'tenant_acme', stream: 'siem' },
    });
  });

  it('throws on a non-zero code, and on HTTP errors', async () => {
    const bad = recorder(200, JSON.stringify({ text: 'Incorrect index', code: 7 }));
    const down = recorder(503, 'down');

    await expect(
      splunk({ url: 'https://s.example.com', token: 't', fetch: bad.fetch }).send(batch()),
    ).rejects.toThrow(/Incorrect index/);
    await expect(
      splunk({ url: 'https://s.example.com', token: 't', fetch: down.fetch }).send(batch()),
    ).rejects.toThrow(/HTTP 503/);
    expect(() => splunk({ url: 'https://s.example.com', token: '' })).toThrow(AuditConfigError);
  });
});

describe('otlp', () => {
  it('posts OTLP/HTTP JSON log records', async () => {
    const { calls, fetch } = recorder();
    const mixed = batch();

    mixed.entries[1] = entry(2, 'denied');

    await otlp({ url: 'http://collector:4318/v1/logs', headers: { 'x-t': '1' }, fetch }).send(
      mixed,
    );

    const call = calls[0]!;
    const body = JSON.parse(call.body) as {
      resourceLogs: {
        resource: unknown;
        scopeLogs: { scope: unknown; logRecords: Record<string, unknown>[] }[];
      }[];
    };
    const resource = body.resourceLogs[0]!;
    const records = resource.scopeLogs[0]!.logRecords;

    expect(call.url).toBe('http://collector:4318/v1/logs');
    expect(call.headers['x-t']).toBe('1');
    expect(resource.resource).toEqual({
      attributes: [{ key: 'service.name', value: { stringValue: 'auditeur' } }],
    });
    expect(resource.scopeLogs[0]!.scope).toEqual({ name: 'auditeur' });
    expect(records[0]).toEqual({
      timeUnixNano: '1772360430123000000',
      observedTimeUnixNano: '1772360431000000000',
      severityNumber: 9,
      severityText: 'INFO',
      body: { stringValue: JSON.stringify(entry(1)) },
      attributes: [
        { key: 'auditeur.tenant_id', value: { stringValue: 'tenant_acme' } },
        { key: 'auditeur.stream_id', value: { stringValue: 'siem' } },
        { key: 'auditeur.action', value: { stringValue: 'invoice.updated' } },
        { key: 'auditeur.entry_id', value: { stringValue: 'ae_1' } },
        { key: 'auditeur.sequence', value: { intValue: '1' } },
      ],
    });

    expect(records[1]).toMatchObject({ severityNumber: 13, severityText: 'WARN' });
  });

  it('throws on a failure, and needs a url', async () => {
    const { fetch } = recorder(500);

    await expect(otlp({ url: 'http://c:4318/v1/logs', fetch }).send(batch())).rejects.toThrow(
      /HTTP 500/,
    );
    expect(() => otlp({ url: 'not a url' })).toThrow(AuditConfigError);
  });
});

describe('destinationUrls', () => {
  it('gives the default AWS URL for an S3 stream with no endpoint', () => {
    const base = { ...S3_KEYS, bucket: 'logs', region: 'eu-west-1' };

    expect(destinationUrls(s3(base).spec)).toEqual(['https://logs.s3.eu-west-1.amazonaws.com']);
    expect(destinationUrls(s3({ ...base, bucket: 'acme.logs' }).spec)).toEqual([
      'https://s3.eu-west-1.amazonaws.com/acme.logs',
    ]);
    expect(destinationUrls(s3({ ...base, region: 'cn-north-1' }).spec)).toEqual([
      'https://logs.s3.cn-north-1.amazonaws.com.cn',
    ]);
    expect(destinationUrls(s3({ ...base, endpoint: 'http://localhost:9000' }).spec)).toEqual([
      'http://localhost:9000',
    ]);
  });
});

describe('destinationFromSpec', () => {
  it('rebuilds each destination from its spec, without the fetch function', async () => {
    const { calls, fetch } = recorder(200, JSON.stringify({ code: 0 }));
    const built: StorableDestination[] = [
      webhook({ url: 'https://h.example.com/in', secret, fetch }),
      s3({ ...S3_KEYS, bucket: 'logs', region: 'eu-west-1', lockDays: 5, fetch }),
      datadog({ apiKey: 'k', tags: ['a:b'], fetch }),
      splunk({ url: 'https://s.example.com', token: 't', fetch }),
      otlp({ url: 'http://c:4318/v1/logs', serviceName: 'x', fetch }),
    ];

    for (const destination of built) {
      const stored = JSON.parse(JSON.stringify(destination.spec)) as typeof destination.spec;

      expect(JSON.stringify(stored)).not.toContain('fetch');

      const rebuilt = destinationFromSpec(stored);

      expect(rebuilt.type).toBe(destination.type);
      expect(rebuilt.spec).toEqual(destination.spec);
    }

    expect(calls).toHaveLength(0);
  });

  it('throws on an unknown type', () => {
    expect(() => destinationFromSpec({ type: 'carrier-pigeon', config: {} })).toThrow(
      AuditConfigError,
    );
  });
});
