import { AuditValidationError } from '~/errors.ts';

export interface LoopOptions {
  /** How long to wait after a run that left nothing behind. Defaults to 2000 ms. */
  intervalMs?: number;
  /** Called when a run fails, or reports an error; the loop keeps going. Defaults to `console.error`. */
  onError?: (error: unknown) => void;
}

export interface Loop {
  /** Stops the loop and waits for the run in progress, if any. */
  stop(): Promise<void>;
}

/** What one run reports to the loop. */
export interface LoopRun {
  /** Run again at once: there may be more to do. */
  more: boolean;
  errors: readonly unknown[];
}

const DEFAULT_INTERVAL_MS = 2000;

/** The most items one run of `seal()`, `deliver()` or `forward()` takes: a whole number of 1 or more. */
export function checkRunLimit(limit: number | undefined): void {
  if (limit !== undefined && (!Number.isSafeInteger(limit) || limit < 1)) {
    throw new AuditValidationError('limit must be a whole number of 1 or more');
  }
}

/**
 * Runs `run` again and again, for long-running servers: at once while there is more to do.
 * The loop keeps the process alive until `stop()`.
 */
export function startLoop(run: () => Promise<LoopRun>, options: LoopOptions): Loop {
  const intervalMs = options.intervalMs ?? DEFAULT_INTERVAL_MS;
  const onError = options.onError ?? ((error: unknown) => console.error('auditeur:', error));
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running: Promise<void> | undefined;

  function schedule(delay: number): void {
    if (stopped) return;

    timer = setTimeout(() => {
      running = tick();
    }, delay);
  }

  function report(error: unknown): void {
    try {
      onError(error);
    } catch {
      // A failing hook must never stop the loop.
    }
  }

  async function tick(): Promise<void> {
    let delay = intervalMs;

    try {
      const result = await run();

      for (const error of result.errors) report(error);

      if (result.more) delay = 0;
    } catch (error) {
      report(error);
    }

    schedule(delay);
  }

  schedule(0);

  return {
    async stop() {
      stopped = true;
      clearTimeout(timer);
      await running;
    },
  };
}
