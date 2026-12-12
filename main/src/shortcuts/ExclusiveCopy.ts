const RELEASE_MODIFIERS = ["29:0", "97:0", "42:0", "54:0", "56:0", "100:0", "125:0", "126:0"];
type Runner = (args: string[], timeoutMs: number) => Promise<void>;
export class ExclusiveCopy {
  private active?: Promise<void>;
  private stopping = false;
  private disabled = false;
  private readonly runner: Runner;
  private readonly report: (message: string) => void;
  constructor(runner: Runner, report: (message: string) => void) {
    this.runner = runner;
    this.report = report;
  }

  run(stillValid: () => boolean, delay: number): Promise<void> {
    if (this.stopping || this.disabled) return Promise.reject(new Error("Wayland input disabled"));
    if (this.active) return Promise.reject(new Error("Previous input batch is still releasing keys"));
    // No queue of stale copies. Check the focus immediately before sending.
    const job = Promise.resolve().then(async () => {
      if (this.stopping || !stillValid()) throw new Error("Game lost focus before synthesis");
      try {
        await this.runner(["key", "--key-delay", String(delay), "29:1", "46:1", "46:0", "29:0", ...RELEASE_MODIFIERS], 500 + 12 * delay);
      } catch (error) {
        try {
          // The previous child has closed. Release only keys, never retry Ctrl+C.
          await this.runner(["key", "--key-delay", "10", "46:0", ...RELEASE_MODIFIERS], 600);
        } catch (cleanupError) {
          this.disabled = true;
          this.report("Modifier cleanup failed; restart EE2: " + String(cleanupError));
        }
        throw error;
      }
    });
    this.active = job;
    void job.finally(() => { if (this.active === job) this.active = undefined; }).catch(() => {});
    return job;
  }
  async stop(): Promise<void> {
    this.stopping = true;
    await this.active?.catch(() => {});
  }
}
