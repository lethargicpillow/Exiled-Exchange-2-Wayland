// The generation is not an authentication credential: the caller must also
// be the session bus's pinned KWin owner. It only rejects obsolete callbacks.
export class TrackerHealth {
  private generation: string | null = null;
  private ready = false;
  private expectsHeartbeat = false;
  private lastHeartbeat = 0;
  private readyPromise: Promise<boolean> = Promise.resolve(false);
  private settleReady: ((ready: boolean) => void) | null = null;

  begin(generation: string) {
    this.invalidate();
    this.generation = generation;
    this.readyPromise = new Promise((resolve) => {
      this.settleReady = resolve;
    });
  }

  isCurrent(generation: string) {
    return this.generation === generation;
  }

  accepts(generation: string) {
    return this.ready && this.isCurrent(generation);
  }

  markReady(generation: string, heartbeat: boolean, now: number) {
    if (!this.isCurrent(generation) || this.ready) return false;
    this.ready = true;
    this.expectsHeartbeat = heartbeat;
    this.lastHeartbeat = now;
    this.settleReady?.(true);
    this.settleReady = null;
    return true;
  }

  heartbeat(generation: string, now: number) {
    if (!this.accepts(generation)) return false;
    this.lastHeartbeat = now;
    return true;
  }

  get isReady() {
    return this.ready;
  }

  get hasHeartbeat() {
    return this.expectsHeartbeat;
  }

  // A monotonic clock avoids wall-clock jumps. No mouse or keyboard activity
  // is required to maintain a live lease.
  failure(now: number, maxSilence: number): string | null {
    if (!this.ready) return "no confirmed script generation";
    if (this.expectsHeartbeat && now - this.lastHeartbeat > maxSilence) {
      return "heartbeat expired";
    }
    return null;
  }

  async waitReady(generation: string, timeout: number): Promise<boolean> {
    if (!this.isCurrent(generation)) return false;
    if (this.ready) return true;
    const promise = this.readyPromise;
    try {
      return (await withDeadline(promise, timeout, "tracker ready")) &&
        this.accepts(generation);
    } catch {
      return false;
    }
  }

  invalidate() {
    this.settleReady?.(false);
    this.settleReady = null;
    this.generation = null;
    this.ready = false;
    this.expectsHeartbeat = false;
  }
}

export async function withDeadline<T>(
  promise: Promise<T>,
  timeout: number,
  label: string,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(label + " timed out")), timeout);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

// run() can return success when a numeric KWin script id points to a different
// script. Only the matching ready handshake proves that our code initialized.
export async function runVerified(options: {
  run: () => Promise<unknown>;
  waitReady: () => Promise<boolean>;
  canContinue: () => boolean;
  onFailure: (message: string) => void;
  startManager?: () => Promise<unknown>;
}): Promise<boolean> {
  if (!options.canContinue()) return false;
  try {
    await options.run();
  } catch (error) {
    options.onFailure("run failed: " + String(error));
  }
  if (!options.canContinue()) return false;
  if (await options.waitReady()) return options.canContinue();
  options.onFailure("run did not confirm initialization");
  if (!options.startManager || !options.canContinue()) return false;
  // KWin's manager starts scripts by its internal object list, not by their
  // numeric D-Bus path. Use this only as a bounded fallback.
  try {
    await options.startManager();
  } catch (error) {
    options.onFailure("manager start failed: " + String(error));
  }
  if (!options.canContinue()) return false;
  return (await options.waitReady()) && options.canContinue();
}
