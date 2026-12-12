// Spaces out request starts: at most one start per `minGapMs`, in arrival order.
// One worker process runs one task, so one pacer per process is one pacer per task.

export interface Pacer {
  /** Resolves when this caller may start its request. */
  next(signal?: AbortSignal): Promise<void>;
}

export interface Clock {
  now(): number;
  sleep(ms: number, signal?: AbortSignal): Promise<void>;
}

export const realClock: Clock = {
  now: () => Date.now(),
  sleep: (ms, signal) =>
    new Promise((resolve, reject) => {
      if (signal?.aborted) return reject(signal.reason);
      const onAbort = () => {
        clearTimeout(timer);
        reject(signal?.reason);
      };
      const timer = setTimeout(() => {
        signal?.removeEventListener('abort', onAbort);
        resolve();
      }, ms);
      signal?.addEventListener('abort', onAbort, { once: true });
    }),
};

export function createPacer(minGapMs: number, clock: Clock = realClock): Pacer {
  let nextSlot = 0;
  return {
    async next(signal) {
      // Claim the slot synchronously, so callers that arrive together get different slots.
      const start = Math.max(clock.now(), nextSlot);
      nextSlot = start + minGapMs;
      const wait = start - clock.now();
      if (wait > 0) await clock.sleep(wait, signal);
    },
  };
}
