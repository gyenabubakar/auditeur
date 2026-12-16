import { describe, expect, it, vi } from 'vitest';
import { startLoop } from './loop.ts';

describe('startLoop()', () => {
  it('keeps going when the onError hook throws', async () => {
    let runs = 0;
    const loop = startLoop(
      async () => {
        runs += 1;

        if (runs === 1) throw new Error('run failed');

        return { more: false, errors: [new Error('reported')] };
      },
      {
        intervalMs: 5,
        onError: () => {
          throw new Error('hook failed');
        },
      },
    );

    await vi.waitFor(() => expect(runs).toBeGreaterThanOrEqual(3));
    await loop.stop();
  });

  it('keeps the process alive until it is stopped', async () => {
    const refs: boolean[] = [];
    const setTimer = globalThis.setTimeout;
    const spy = vi.spyOn(globalThis, 'setTimeout').mockImplementation(((
      ...args: Parameters<typeof setTimeout>
    ) => {
      const timer = setTimer(...args) as unknown as { hasRef(): boolean };

      // Only the loop's own timers, checked after the loop is done with each one but before it
      // fires: on Bun a timer that has fired no longer counts as keeping the process alive.
      if (new Error().stack?.includes('loop.ts')) queueMicrotask(() => refs.push(timer.hasRef()));

      return timer;
    }) as typeof setTimeout);
    let runs = 0;
    const loop = startLoop(
      async () => {
        runs += 1;

        return { more: runs < 3, errors: [] };
      },
      { intervalMs: 5 },
    );

    await vi.waitFor(() => expect(runs).toBeGreaterThanOrEqual(4));
    await loop.stop();
    spy.mockRestore();

    expect(refs.length).toBeGreaterThanOrEqual(4);
    expect(refs.every(Boolean)).toBe(true);
  });
});
