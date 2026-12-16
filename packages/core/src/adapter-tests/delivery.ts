import { expect, it, vi } from 'vitest';
import { createInstance } from '~/auditeur.ts';
import { defineEvent } from '~/events/index.ts';
import type { KeyStore } from '~/adapter.ts';
import type { Auditeur, AuditeurOptions } from '~/auditeur-types.ts';
import type { DeliveryBatch, Destination, StorableDestination } from '~/delivery/index.ts';
import type { AuditEntryView } from '~/query/view.ts';
import type { ConformanceHarness } from './conformance.ts';

type WithHarness<Tx> = (fn: (harness: ConformanceHarness<Tx>) => Promise<void>) => Promise<void>;
type KeyStoreOf<Tx> = (adapter: ConformanceHarness<Tx>['adapter']) => Promise<KeyStore<unknown>>;

const TENANT = 'tenant_delivery';
const CONTEXT = { tenantId: TENANT, actor: { type: 'system' as const, name: 'conformance' } };

const Pinged = defineEvent('conformance.pinged', { standalone: true, target: 'probe' });
/** Needs a transaction, so one can roll back. */
const Changed = defineEvent('conformance.probe_changed', { target: 'probe' });
const LoginFailed = defineEvent('conformance.login_failed', {
  standalone: true,
  // No affectedUser is given: a missing value must count as null, not throw.
  coalesce: { key: (e) => [e.origin?.ip, e.affectedUser?.id], after: 3, window: '1s' },
});

const DELIVERY_EVENTS = { Pinged, Changed, LoginFailed };

/** Batches each recorder received, by recorder id. A recorder can fail its next sends. */
const received = new Map<string, DeliveryBatch[]>();
const failNext = new Map<string, number>();

function recorder(id: string): StorableDestination {
  return { type: 'recorder', spec: { type: 'recorder', config: { id } }, send: sendTo(id) };
}

function sendTo(id: string): Destination['send'] {
  return async (batch) => {
    received.set(id, [...(received.get(id) ?? []), batch]);

    const left = failNext.get(id) ?? 0;

    if (left > 0) {
      failNext.set(id, left - 1);
      // Received, then failed: as a crash before the cursor moved. It must come again.
      throw new Error('recorder told to fail');
    }
  };
}

function sequences(id: string): number[] {
  return (received.get(id) ?? []).flatMap((batch) =>
    batch.entries.map((entry) => entry.seal!.sequence),
  );
}

async function setup<Tx>(h: ConformanceHarness<Tx>, keyStoreOf: KeyStoreOf<Tx>, extra = {}) {
  const audit = createInstance(
    {
      database: h.adapter,
      events: DELIVERY_EVENTS,
      keys: await keyStoreOf(h.adapter),
      destinations: {
        recorder: (config) => ({ type: 'recorder', send: sendTo(String(config.id)) }),
      },
      ...extra,
    } as AuditeurOptions<unknown>,
    true,
  ) as unknown as Auditeur<unknown, typeof DELIVERY_EVENTS>;

  function ping(target: string) {
    return audit.context.run(CONTEXT, () => audit.log.Pinged({ target: { id: target } }));
  }

  return { audit, ping, inContext: <T>(fn: () => Promise<T>) => audit.context.run(CONTEXT, fn) };
}

/** The delivery part of conformance v6: streams, alerts and coalescing. */
export function describeDelivery<Tx>(
  withHarness: WithHarness<Tx>,
  keyStoreOf: KeyStoreOf<Tx>,
): void {
  it('delivers sealed entries at least once and in order, never one that rolled back', () =>
    withHarness(async (h) => {
      const { audit, ping, inContext } = await setup(h, keyStoreOf);
      const id = `r_${crypto.randomUUID()}`;

      await ping('before');
      await audit.seal();

      const stream = await inContext(() =>
        audit.streams.create({ destination: recorder(id), filter: 'action:conformance.*' }),
      );

      await ping('a');
      await expect(
        h.transaction(async (tx) => {
          await audit.context.run(CONTEXT, () =>
            audit.log.Changed({ tx: tx as never, target: { id: 'rolled_back' } }),
          );
          throw new Error('roll back');
        }),
      ).rejects.toThrow('roll back');
      await ping('b');
      // Sealed: 1 before, 2 the stream's own entry, 3 a, 4 b.
      await audit.seal();

      failNext.set(id, 1);

      expect(await audit.deliver()).toMatchObject({ sent: 0, failed: 1 });

      // The failed batch was not acknowledged: resume skips the backoff, and it comes again.
      await inContext(() => audit.streams.resume({ streamId: stream.streamId }));

      expect(await audit.deliver()).toMatchObject({ sent: 1, failed: 0 });

      const targets = received
        .get(id)!
        .at(-1)!
        .entries.map((entry) => entry.target?.id);

      expect(targets).toEqual(['a', 'b']);
      expect(sequences(id)).toEqual([3, 4, 3, 4]);
      expect(await audit.deliver()).toMatchObject({ sent: 0 });
    }));

  it('sends each batch once when two workers run at the same moment', () =>
    withHarness(async (h) => {
      const { audit, ping, inContext } = await setup(h, keyStoreOf);
      const id = `r_${crypto.randomUUID()}`;

      await inContext(() =>
        audit.streams.create({ destination: recorder(id), filter: 'target:x' }),
      );
      await ping('x');
      await audit.seal();

      const runs = await Promise.all([audit.deliver(), audit.deliver()]);

      expect(runs.reduce((sum, run) => sum + run.sent, 0)).toBe(1);
      expect(sequences(id)).toHaveLength(1);
    }));

  it('keeps delivering to other streams, and keeps sealing, while one stream fails', () =>
    withHarness(async (h) => {
      const { audit, ping, inContext } = await setup(h, keyStoreOf);
      const down = `r_${crypto.randomUUID()}`;
      const up = `r_${crypto.randomUUID()}`;

      const downStream = await inContext(() =>
        audit.streams.create({ destination: recorder(down), filter: 'target:x' }),
      );
      const upStream = await inContext(() =>
        audit.streams.create({ destination: recorder(up), filter: 'target:x' }),
      );
      failNext.set(down, 1000);

      await ping('x');
      await audit.seal();
      await audit.deliver();
      await ping('x');

      expect(await audit.seal()).toMatchObject({ sealed: 1 });

      await audit.deliver();

      expect(sequences(up)).toEqual([3, 4]);
      expect(sequences(down)).toEqual([3]);

      // health() shows the stream that is behind, and not the one that is caught up.
      const lag = (await audit.health()).streams.filter((stream) => stream.tenantId === TENANT);

      expect(lag.map((stream) => stream.streamId)).toContain(downStream.streamId);
      expect(lag.map((stream) => stream.streamId)).not.toContain(upStream.streamId);
      const behind = lag.find((stream) => stream.streamId === downStream.streamId)!;

      expect(behind).toMatchObject({ failures: 1, lastError: 'recorder told to fail' });
      expect(behind.behind).toBeGreaterThanOrEqual(2);
      failNext.delete(down);
    }));

  it('sends only what the filter picks, stops while paused, and sends again on replay', () =>
    withHarness(async (h) => {
      const { audit, ping, inContext } = await setup(h, keyStoreOf);
      const id = `r_${crypto.randomUUID()}`;
      const stream = await inContext(() =>
        audit.streams.create({ destination: recorder(id), filter: 'target:keep', from: 'start' }),
      );

      await ping('keep');
      await ping('drop');
      await ping('keep');
      // Sealed: 1 the stream's own entry, 2 keep, 3 drop, 4 keep.
      await audit.seal();
      await audit.deliver();

      expect(sequences(id)).toEqual([2, 4]);

      await inContext(() => audit.streams.pause({ streamId: stream.streamId }));
      await ping('keep');
      // 5 the pause, 6 keep.
      await audit.seal();

      expect(await audit.deliver()).toMatchObject({ sent: 0 });

      await inContext(() => audit.streams.replay({ streamId: stream.streamId, fromSequence: 1 }));
      await inContext(() => audit.streams.resume({ streamId: stream.streamId }));
      await audit.deliver();

      expect(sequences(id)).toEqual([2, 4, 2, 4, 6]);

      const [view] = await inContext(() => audit.streams.list());

      // Up to the head when it was read: the replay and resume entries are not sealed yet.
      expect(view).toMatchObject({ status: 'active', destinationType: 'recorder', cursor: 6 });
      expect(JSON.stringify(view)).not.toContain(id);
    }));

  it('logs every change to a stream, without its settings', () =>
    withHarness(async (h) => {
      const { audit, inContext } = await setup(h, keyStoreOf);
      const id = `r_${crypto.randomUUID()}`;
      const stream = await inContext(() => audit.streams.create({ destination: recorder(id) }));

      await inContext(() => audit.streams.pause({ streamId: stream.streamId }));
      await inContext(() => audit.streams.delete({ streamId: stream.streamId }));

      const logged = await inContext(() =>
        audit.query({
          filter:
            'action:audit_log.stream_created action:audit_log.stream_updated action:audit_log.stream_deleted',
        }),
      );

      expect(logged.entries.map((entry) => entry.action).sort()).toEqual([
        'audit_log.stream_created',
        'audit_log.stream_deleted',
        'audit_log.stream_updated',
      ]);
      expect(JSON.stringify(logged.entries)).not.toContain(id);
    }));

  it('alerts on matching entries, at most once per throttle', () =>
    withHarness(async (h) => {
      const id = `r_${crypto.randomUUID()}`;
      const { audit, ping } = await setup(h, keyStoreOf, {
        alerts: [
          { id: 'probe-hit', filter: 'target:hit', throttle: '1h', destination: recorder(id) },
        ],
      });

      await ping('first');
      await audit.seal();
      // The first run only marks where the rule starts: it alerts on what is sealed after.
      await audit.deliver();
      await ping('hit');
      await ping('miss');
      await audit.seal();

      expect(await audit.deliver()).toMatchObject({ alerts: 1 });

      await ping('hit');
      await audit.seal();

      expect(await audit.deliver()).toMatchObject({ alerts: 0 });
      expect(received.get(id)!.map((batch) => batch.streamId)).toEqual(['alert:probe-hit']);
      expect(received.get(id)![0]!.entries.map((entry) => entry.target?.id)).toEqual(['hit']);
    }));

  it('alerts on the first entries of a tenant the rule has not seen yet', () =>
    withHarness(async (h) => {
      const id = `r_${crypto.randomUUID()}`;
      const { audit, ping } = await setup(h, keyStoreOf, {
        alerts: [{ id: 'probe-hit', filter: 'target:hit', destination: recorder(id) }],
      });
      const other = { ...CONTEXT, tenantId: `${TENANT}_new` };

      await ping('first');
      await audit.seal();
      await audit.deliver();
      await audit.context.run(other, () => audit.log.Pinged({ target: { id: 'hit' } }));
      await audit.seal();
      // The first run sees the new tenant, the next one reads it from its first entry.
      await audit.deliver();
      await audit.deliver();

      expect(received.get(id)?.map((batch) => batch.tenantId)).toEqual([other.tenantId]);
    }));

  it('keeps a rule going when its when() throws on one entry', () =>
    withHarness(async (h) => {
      const id = `r_${crypto.randomUUID()}`;
      const { audit, ping } = await setup(h, keyStoreOf, {
        alerts: [
          {
            id: 'probe-any',
            filter: 'action:conformance.pinged',
            when: (entry: AuditEntryView) => {
              if (entry.target?.id === 'poison') throw new Error('bad rule code');

              return true;
            },
            destination: recorder(id),
          },
        ],
      });

      await ping('first');
      await audit.seal();
      await audit.deliver();
      await ping('poison');
      await ping('after');

      await audit.seal();

      const run = await audit.deliver();

      expect(run.errors.map((error) => error.message).join()).toMatch(/when\(\) threw/);
      expect(sequences(id).length).toBe(1);
      expect(received.get(id)![0]!.entries.map((entry) => entry.target?.id)).toEqual(['after']);
    }));

  it('keeps a window that was counted again after it was read', () =>
    withHarness(async (h) => {
      const hit = {
        tenantId: TENANT,
        action: 'conformance.late_window',
        keyHash: 'late',
        windowStart: '2000-01-01T00:00:00.000Z',
        windowEnd: '2000-01-01T00:00:01.000Z',
        after: 1,
      };

      const query = { before: '2000-01-02T00:00:00.000Z', limit: 100 };

      async function ofHit() {
        return (await h.adapter.closedCoalesceWindows(query)).filter(
          (window) => window.action === hit.action,
        );
      }

      await h.adapter.coalesce(null, hit);
      await h.adapter.coalesce(null, hit);

      const [read] = await ofHit();

      expect(read!.count).toBe(2);

      await h.adapter.coalesce(null, hit);
      await h.adapter.closeCoalesceWindow({ window: read!, recorded: null, outbox: false });

      const [kept] = await ofHit();

      expect(kept!.count).toBe(3);

      await h.adapter.closeCoalesceWindow({ window: kept!, recorded: null, outbox: false });

      expect(await ofHit()).toHaveLength(0);
    }));

  it('coalesces a flood: the first few in full, then one entry with the exact count', () =>
    withHarness(async (h) => {
      const { audit } = await setup(h, keyStoreOf);
      const flood = { ...CONTEXT, origin: { ip: '198.51.100.7' } };

      // The window comes from the JS clock. Frozen at a window start, a slow database cannot
      // spread the 50 writes over more than one window.
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(Math.floor(Date.now() / 1000) * 1000);

      try {
        for (let attempt = 0; attempt < 50; attempt++) {
          await audit.context.run(flood, () => audit.deny.LoginFailed({ reason: 'bad password' }));
        }
      } finally {
        vi.useRealTimers();
      }

      // The open windows keep the key, an IP here, encrypted.
      const open = await h.adapter.closedCoalesceWindows({
        before: '9999-01-01T00:00:00.000Z',
        limit: 100,
      });

      expect(open.length).toBeGreaterThan(0);
      expect(JSON.stringify(open)).not.toContain('198.51.100.7');

      await new Promise((resolve) => setTimeout(resolve, 1100));
      // Sealing alone, as a standalone sealer does, leaves the windows to the delivery worker.
      await audit.seal();

      expect(
        await h.adapter.closedCoalesceWindows({ before: await h.adapter.now(), limit: 100 }),
      ).not.toHaveLength(0);

      // A worker built without the event: each window keeps its own `after`, so the summary
      // counts stay right.
      const worker = createInstance(
        { database: h.adapter, events: {}, keys: await keyStoreOf(h.adapter) },
        true,
      );

      await worker.deliver();
      await audit.seal();

      const stored = await h.adapter.scan(TENANT, { limit: 1000 });
      const logins = stored.filter((entry) => entry.index.action === 'conformance.login_failed');
      const summaries = await audit.context.run(CONTEXT, () =>
        audit.query({ filter: 'action:audit_log.coalesced' }),
      );

      const metadata = summaries.entries.map((entry) => entry.metadata as Record<string, number>);

      expect(logins).toHaveLength(3);
      expect(metadata).toHaveLength(1);
      expect(metadata[0]!.heldBack).toBe(47);

      for (const summary of metadata) {
        expect(summary).toMatchObject({ action: 'conformance.login_failed', written: 3 });
        expect(summary.count).toBe(summary.written! + summary.heldBack!);
        // The key can hold an IP or an email, and erasing that person could not reach it here.
        expect(summary).not.toHaveProperty('key');
        expect(summary).toHaveProperty('keyHash');
      }
    }));
}
