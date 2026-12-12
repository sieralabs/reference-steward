const MAX_TIMER_INTERVAL_MS = 2_147_483_647;

export function assertSupportedSchedulerInterval(intervalMs: number): void {
  if (!Number.isFinite(intervalMs) || intervalMs > MAX_TIMER_INTERVAL_MS) {
    throw new RangeError(
      `Scheduler interval must be a finite number no greater than 2147483647ms, received ${intervalMs}`,
    );
  }
}

export interface SchedulerOptions {
  evaluate: () => Promise<void> | void;
  intervalMs?: number;
  now?: () => number;
  onError?: (error: unknown) => void;
}

/**
 * Small dependency-free scheduler. Ticks never overlap: a slow evaluation
 * defers the next run until the current one settles, and timers are unref'd so
 * a scheduler alone cannot keep a process alive.
 */
export class StewardScheduler {
  private timer?: ReturnType<typeof setInterval>;
  private running?: Promise<void>;

  constructor(private readonly options: SchedulerOptions) {
    assertSupportedSchedulerInterval(options.intervalMs ?? 60_000);
  }

  start(): void {
    if (this.timer) return;
    const intervalMs = this.options.intervalMs ?? 60_000;
    if (intervalMs <= 0) return;
    this.timer = setInterval(() => {
      void this.runOnce();
    }, intervalMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
  }

  async runOnce(): Promise<void> {
    if (this.running) return this.running;
    const running = Promise.resolve().then(async () => {
      try {
        await this.options.evaluate();
      } catch (error) {
        if (this.options.onError) this.options.onError(error);
        else throw error;
      } finally {
        if (this.running === running) this.running = undefined;
      }
    });
    this.running = running;
    return this.running;
  }

  /** Stops future ticks and waits for an in-flight evaluation to finish. */
  async stopAndDrain(): Promise<void> {
    this.stop();
    await this.running;
  }

  get isRunning(): boolean {
    return this.running !== undefined;
  }

  get isScheduled(): boolean {
    return this.timer !== undefined;
  }
}
