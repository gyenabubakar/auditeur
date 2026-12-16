import { describe, expect, it } from 'vitest';
import type { StandardSchemaV1 } from '@standard-schema/spec';
import { createInstance } from '~/auditeur.ts';
import { AuditPermissionError, AuditValidationError } from '~/errors.ts';
import { defineEvent } from '~/events/index.ts';
import { memoryAdapter } from '~/memory/adapter.ts';
import { soc2 } from '~/packs/soc2.ts';
import { d } from '~/query/describe.ts';
import { toDTO, toDTOPage } from '~/query/dto.ts';
import { FILTER_KEYS, FILTER_VALUES, parseFilter } from '~/query/filter.ts';
import { issueKeys } from '~/schema.ts';
import {
  CreateStreamInput,
  ExportInput,
  QueryInput,
  StreamIdInput,
  UpdateStreamInput,
} from '~/schemas/index.ts';
import { TEST_KEK } from '~/testing/index.ts';
import type { DeliveryBatch, StorableDestination } from '~/delivery/types.ts';
import type { AuditEntryView } from '~/query/view.ts';
import { presetsOf } from './source.ts';

const TENANT = 'tenant_acme';
const ZOE = { id: 'usr_zoe', email: 'zoe@example.com', name: 'Zoë' };
const CONTEXT = { tenantId: TENANT, actor: { type: 'user' as const, user: ZOE } };
const Pinged = defineEvent('probe.pinged', {
  standalone: true,
  target: 'probe',
  describe: {
    en: () => d`pinged at ${new Date('2026-03-01T00:00:00.000Z')} with ${10n} and ${{ n: 1n }}`,
  },
});

function setup(send: (batch: DeliveryBatch) => Promise<void> = async () => undefined) {
  const audit = createInstance(
    {
      database: memoryAdapter(),
      events: { Pinged },
      keys: { kek: TEST_KEK },
      destinations: { probe: () => ({ type: 'probe', send }) },
    },
    true,
  );
  const probe: StorableDestination = {
    type: 'probe',
    spec: { type: 'probe', config: {} },
    send,
  };

  return { audit, probe };
}

async function readActions(audit: ReturnType<typeof setup>['audit'], action: string) {
  return (await audit.context.run(CONTEXT, () => audit.query({ filter: { action } }))).entries;
}

describe('toDTO', () => {
  it('turns every description value into JSON', async () => {
    const { audit } = setup();

    await audit.context.run(CONTEXT, () => audit.log.Pinged({ target: { id: 'p1' } }));

    const page = await audit.context.run(CONTEXT, () =>
      audit.query({ filter: 'action:probe.pinged' }),
    );
    const dto = toDTOPage(page);

    expect(dto.nextCursor).toBeNull();
    expect(dto.entries[0]!.description).toEqual([
      { kind: 'text', text: 'pinged at ' },
      { kind: 'value', value: '2026-03-01T00:00:00.000Z' },
      { kind: 'text', text: ' with ' },
      { kind: 'value', value: '10' },
      { kind: 'text', text: ' and ' },
      { kind: 'value', value: { n: '1' } },
    ]);
    expect(JSON.parse(JSON.stringify(dto))).toEqual(dto);
  });

  it('keeps Redacted values as they are', () => {
    const view = {
      actor: { type: 'user', user: { id: 'u', email: { $redacted: 'erased' }, name: null } },
      description: [{ kind: 'redacted', reason: 'pii' }],
    } as unknown as AuditEntryView;

    expect(toDTO(view)).toEqual(view);
  });
});

describe('filter autocomplete lists', () => {
  it('lists keys and values that parseFilter accepts', () => {
    for (const key of FILTER_KEYS) {
      const sample = { created: '2026-03', country: 'GH' }[key as string] ?? 'x';
      const values = FILTER_VALUES[key] ?? [sample];

      for (const value of values) expect(() => parseFilter(`${key}:${value}`)).not.toThrow();
    }
  });
});

function validate(schema: StandardSchemaV1, value: unknown) {
  const result = schema['~standard'].validate(value) as StandardSchemaV1.Result<unknown>;

  if (result.issues) return { issues: result.issues.map((issue) => ({ path: issueKeys(issue) })) };

  return { value: result.value };
}

describe('source schemas', () => {
  it('accepts a query and normalizes its filter', () => {
    expect(validate(QueryInput, { filter: 'outcome:denied', limit: 50 })).toEqual({
      value: { filter: { outcome: ['denied'] }, limit: 50 },
    });
    expect(validate(QueryInput, { filter: { action: 'member.*' }, cursor: null })).toEqual({
      value: { filter: { action: ['member.*'] }, cursor: null },
    });
  });

  it('reports bad and unknown fields by path', () => {
    const result = validate(QueryInput, { filter: 'nope', limit: 5000, extra: 1 });

    expect(result.issues?.map((issue) => issue.path)).toEqual([['filter'], ['limit'], ['extra']]);
    expect(validate(QueryInput, 'x').issues).toHaveLength(1);
  });

  it('checks exports and stream inputs', () => {
    expect(validate(ExportInput, { format: 'csv' })).toEqual({
      value: { filter: {}, format: 'csv' },
    });
    expect(validate(ExportInput, { format: 'xlsx' }).issues).toHaveLength(1);
    expect(validate(StreamIdInput, { id: '' }).issues).toHaveLength(1);
    expect(
      validate(CreateStreamInput, {
        destination: { type: 'webhook', config: { url: 'https://example.com' } },
        filter: 'outcome:denied',
        pii: 'mask',
      }),
    ).toEqual({
      value: {
        destination: { type: 'webhook', config: { url: 'https://example.com' } },
        filter: { outcome: ['denied'] },
        pii: 'mask',
      },
    });
    expect(validate(CreateStreamInput, { destination: { type: 'webhook' } }).issues).toHaveLength(
      1,
    );

    expect(validate(UpdateStreamInput, { id: 's', filter: null })).toEqual({
      value: { id: 's', filter: null },
    });
  });
});

describe('presetsOf', () => {
  it('lists each pack question once, with its control', () => {
    const presets = presetsOf(soc2);
    const filters = presets.map((preset) => preset.filter);

    expect(presets.length).toBeGreaterThan(0);
    expect(new Set(filters).size).toBe(filters.length);
    expect(presets[0]!.control).toBe(soc2.controls[0]!.id);
  });
});

describe('bind() readers', () => {
  it('reads and logs as the bound reader outside any context', async () => {
    const { audit } = setup();
    const page = await audit.bind(CONTEXT).query();

    expect(page.entries).toEqual([]);

    const [viewed] = await readActions(audit, 'audit_log.viewed');

    expect(viewed!.actor).toMatchObject({ type: 'user', user: { id: ZOE.id } });
  });

  it('streams an export read after the context is gone, and logs a cancelled one', async () => {
    const { audit } = setup();

    await audit.context.run(CONTEXT, () => audit.log.Pinged({ target: { id: 'p1' } }));

    const stream = await audit.context.run(CONTEXT, () => audit.exportStream({ format: 'ndjson' }));
    const text = await new Response(stream).text();

    expect(text.trim().split('\n')).toHaveLength(1);

    const cancelled = await audit.bind(CONTEXT).exportStream({ format: 'csv' });
    const reader = cancelled.getReader();

    await reader.read();
    await reader.cancel();

    const exported = await readActions(audit, 'audit_log.exported');

    expect(exported.map((entry) => entry.metadata.complete).sort()).toEqual([false, true]);
    expect(exported.every((entry) => entry.actor.type === 'user')).toBe(true);
  });

  it('refuses an export before it returns a stream, so a handler can answer 403', async () => {
    const audit = createInstance(
      {
        database: memoryAdapter(),
        events: { Pinged },
        keys: { kek: TEST_KEK },
        authorize: () => ({ allow: false }),
      },
      true,
    );

    await expect(audit.bind(CONTEXT).exportStream({ format: 'csv' })).rejects.toThrow(
      AuditPermissionError,
    );
    await expect(
      setup().audit.bind(CONTEXT).exportStream({ format: 'csv', filter: 'nope' }),
    ).rejects.toThrow(AuditValidationError);
  });
});

describe('streams.test()', () => {
  it('sends one sample entry that is not from the log, and logs the test', async () => {
    const batches: DeliveryBatch[] = [];
    const { audit, probe } = setup(async (batch) => {
      batches.push(batch);
    });
    const stream = await audit.context.run(CONTEXT, () =>
      audit.streams.create({ destination: probe }),
    );

    await expect(
      audit.context.run(CONTEXT, () => audit.streams.test({ streamId: stream.streamId })),
    ).resolves.toEqual({ ok: true });
    expect(batches).toHaveLength(1);
    expect(batches[0]).toMatchObject({ fromSequence: 0, toSequence: 0, checkpoint: null });
    expect(batches[0]!.entries[0]).toMatchObject({
      action: 'audit_log.stream_tested',
      metadata: { test: true },
      seal: null,
    });

    const [tested] = await readActions(audit, 'audit_log.stream_tested');

    expect(tested).toMatchObject({
      target: { id: stream.streamId },
      metadata: { ok: true },
      actor: { type: 'user' },
    });
  });

  it('answers a failed send instead of throwing', async () => {
    const { audit, probe } = setup(async () => {
      throw new Error('HTTP 401');
    });
    const { streamId } = await audit.context.run(CONTEXT, () =>
      audit.streams.create({ destination: probe }),
    );

    await expect(
      audit.context.run(CONTEXT, () => audit.streams.test({ streamId })),
    ).resolves.toEqual({ ok: false, error: 'HTTP 401' });

    const [tested] = await readActions(audit, 'audit_log.stream_tested');

    expect(tested!.metadata).toEqual({ ok: false, error: 'HTTP 401' });
  });

  it('throws for a stream that does not exist', async () => {
    const { audit } = setup();

    await expect(
      audit.context.run(CONTEXT, () => audit.streams.test({ streamId: 'stream_none' })),
    ).rejects.toThrow(AuditValidationError);
  });
});
