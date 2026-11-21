import type { Clock } from "./clock";

export const RUN_INTERVAL_MS = 3_600_000;

export interface Scheduler {
  /** Stops scheduling and resolves when the run in progress, if any, has ended. */
  stop(): Promise<void>;
  /** Resolves when no run is in progress. */
  whenIdle(): Promise<void>;
}

/**
 * R11: one run now, then one every 60 minutes. A run that is still going when the next is due
 * makes that one skip, so runs never overlap.
 */
export function startScheduler(options: {
  readonly clock: Clock;
  readonly run: () => Promise<void>;
  readonly onError?: (error: unknown) => void;
}): Scheduler {
  let current: Promise<void> = Promise.resolve();
  let running = false;
  let stopped = false;
  let cancel: (() => void) | undefined;

  const tick = (): void => {
    if (running || stopped) return;
    running = true;
    let started: Promise<void>;
    try {
      started = options.run();
    } catch (error) {
      started = Promise.reject(error);
    }
    current = started
      .catch((error: unknown) => options.onError?.(error))
      .finally(() => {
        running = false;
      });
  };
  const arm = (): void => {
    cancel = options.clock.after(RUN_INTERVAL_MS, () => {
      if (stopped) return;
      arm();
      tick();
    });
  };

  arm();
  tick();
  return {
    whenIdle: () => current,
    async stop() {
      stopped = true;
      cancel?.();
      await current;
    },
  };
}
