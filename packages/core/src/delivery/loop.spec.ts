import { describe, expect, it, vi } from 'vitest';
import { startLoop } from './loop.ts';

describe('startLoop()', () => {
  it('keeps the process alive until it is stopped', async () => {
    const timers: Array<{ hasRef(): boolean }> = [];
    const setTimer = globalThis.setTimeout;
    const spy = vi.spyOn(globalThis, 'setTimeout').mockImplementation(((
      ...args: Parameters<typeof setTimeout>
    ) => {
      const timer = setTimer(...args);

      timers.push(timer as unknown as { hasRef(): boolean });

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

    expect(timers.length).toBeGreaterThanOrEqual(4);
    expect(timers.every((timer) => timer.hasRef())).toBe(true);
  });
});
