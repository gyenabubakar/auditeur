import { describe, expect, it } from 'vitest';
import type { AuditStreamsSource, StreamDTO } from 'auditeur';
import { AuditStreamsState } from './audit-streams.svelte.ts';

function stream(streamId: string, status: StreamDTO['status'] = 'active'): StreamDTO {
  return { streamId, status } as StreamDTO;
}

function memorySource(): AuditStreamsSource & { streams: StreamDTO[] } {
  const streams = [stream('s1')];

  return {
    streams,
    list: async () => [...streams],
    create: async () => {
      const created = stream(`s${streams.length + 1}`);

      streams.push(created);
      return created;
    },
    update: async (id) => stream(id, 'active'),
    pause: async (id) => {
      streams.splice(
        streams.findIndex((s) => s.streamId === id),
        1,
        stream(id, 'paused'),
      );
    },
    resume: async () => undefined,
    remove: async () => {
      throw new Error('not allowed');
    },
    test: async () => ({ ok: false, error: 'HTTP 401' }),
  };
}

describe('AuditStreamsState', () => {
  it('lists, creates and pauses streams', async () => {
    const state = new AuditStreamsState(memorySource());

    await state.refresh();
    expect(state.streams.map((s) => s.streamId)).toEqual(['s1']);

    const created = await state.create({ destination: { type: 'webhook', config: {} } });

    expect(created?.streamId).toBe('s2');
    expect(state.streams.map((s) => s.streamId)).toEqual(['s1', 's2']);

    expect(await state.pause('s1')).toBe(true);
    expect(state.streams[0]?.status).toBe('paused');
    expect(state.busy).toEqual([]);
  });

  it('keeps each stream busy until its own action ends', async () => {
    const source = memorySource();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const state = new AuditStreamsState({
      ...source,
      test: async (id) => {
        if (id === 's1') await gate;

        return { ok: true } as never;
      },
    });

    const slow = state.test('s1');
    await state.test('s2');

    expect(state.busy).toEqual(['s1']);

    release();
    await slow;

    expect(state.busy).toEqual([]);
  });

  it('keeps a failed action error and returns undefined', async () => {
    const state = new AuditStreamsState(memorySource());

    await state.refresh();

    expect(await state.remove('s1')).toBeUndefined();
    expect(state.error?.message).toBe('not allowed');
    expect(state.failedOn).toBe('s1');
    expect(state.streams).toHaveLength(1);
  });

  it("reads the message of SvelteKit's HttpError, which is not an Error", async () => {
    const refused = { status: 400, body: { message: 'Log streams may not send to 127.0.0.1' } };
    const state = new AuditStreamsState({
      ...memorySource(),
      create: async () => {
        throw refused;
      },
    });

    expect(await state.create({ destination: { type: 'webhook', config: {} } })).toBeUndefined();
    expect(state.error?.message).toBe('Log streams may not send to 127.0.0.1');
    expect(state.failedOn).toBe('new');
  });

  it('keeps each stream test result', async () => {
    const state = new AuditStreamsState(memorySource());

    await state.test('s1');

    expect(state.tests).toEqual({ s1: { ok: false, error: 'HTTP 401' } });
    expect(state.error).toBeNull();
  });
});
