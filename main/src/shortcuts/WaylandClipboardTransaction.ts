type Transaction = {
  readInitial: () => string;
  read: () => Promise<string>;
  write: (text: string) => void;
  synthesize: () => void | Promise<void>;
  stillValid: () => boolean;
  isItem: (text: string) => boolean;
  sleep: (ms: number) => Promise<void>;
  now: () => number;
  marker: string;
  initialDelay: number;
  pollDelay: number;
  limit: number;
  restore: boolean;
  log: (message: string) => void;
};

// Wayland only. A text read/compare/write is best effort, not an atomic
// compositor selection CAS. Never restore over a different observed value.
export async function captureWaylandItem(t: Transaction): Promise<string> {
  const original = t.readInitial();
  let owned = t.marker;
  let success = false;
  let synthesisFailed = false;
  let synthesisError: unknown;
  const start = t.now();
  let polls = 0;
  try {
    t.write(t.marker);
    // Confirm selection ownership before pressing Ctrl+C so an old item in
    // the clipboard cannot be accepted as a fresh capture.
    let confirmed = false;
    for (let attempt = 0; attempt < 3; attempt++) {
      const current = await t.read();
      if (current === t.marker) { confirmed = true; break; }
      if (current !== original) throw new Error("Clipboard changed during preparation");
      if (attempt < 2) await t.sleep(5);
    }
    if (!confirmed) throw new Error("Clipboard marker not acknowledged");
    if (!t.stillValid()) throw new Error("Game lost focus before copy");
    const prepared = t.now();
    t.log(`prepared; preparationMs=${Math.round(prepared - start)}`);
    // Observe child failure while polling, but do not wait for the release
    // tail on a successful copy: this is required for overlay responsiveness.
    void Promise.resolve(t.synthesize()).catch(error => {
      synthesisFailed = true;
      synthesisError = error;
      t.log("synthesis failed: " + String(error));
    });
    const deadline = prepared + t.limit;
    await t.sleep(t.initialDelay);
    while (t.now() < deadline) {
      if (synthesisFailed) throw synthesisError;
      if (!t.stillValid()) throw new Error("Game lost focus while copying");
      const current = await t.read();
      polls++;
      if (synthesisFailed) throw synthesisError;
      if (!t.stillValid()) throw new Error("Game lost focus while reading clipboard");
      if (t.isItem(current)) {
        owned = current;
        success = true;
        t.log(`item ready; elapsedMs=${Math.round(t.now() - prepared)} polls=${polls}`);
        return current;
      }
      if (current !== t.marker) throw new Error("Clipboard changed to non-item data");
      await t.sleep(t.pollDelay);
    }
    throw new Error("Reading clipboard timed out");
  } finally {
    if (!success || t.restore) {
      try {
        // On failed capture, restore only our exact marker; after success,
        // restore only if the captured text is still the current selection.
        if (await t.read() === owned) t.write(original);
      } catch (error) {
        t.log("restore failed: " + String(error));
      }
    }
  }
}
