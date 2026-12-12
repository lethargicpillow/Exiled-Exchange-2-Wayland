import { spawn } from "child_process";
import { uIOhook, UiohookKey } from "uiohook-napi";
import { debug } from "../debug";
import { isKdeWayland } from "../windowing/WaylandTracker";
import { getGuardedCommand, getBundledEnv } from "../linux/BundledBins";
import { ExclusiveCopy } from "./ExclusiveCopy";

const WAYLAND = isKdeWayland();
function uiohookKey(name: string): number | undefined {
  return (UiohookKey as unknown as Record<string, number>)[name];
}

function runYdotool(args: string[], timeoutMs: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const command = getGuardedCommand("ydotool", args);
    debug("[InputSynth]", command.file, args.join(" "));
    const child = spawn(command.file, command.args, {
      stdio: ["ignore", "ignore", "pipe"], env: getBundledEnv(),
    });
    let failure: Error | undefined;
    let stderr = "";
    child.stderr?.on("data", chunk => { if (stderr.length < 2048) stderr += String(chunk).slice(0, 2048 - stderr.length); });
    child.on("error", error => { failure = error; });
    const timer = setTimeout(() => {
      failure = new Error("ydotool timed out");
      child.kill("SIGKILL");
    }, timeoutMs);
    child.once("close", (code, signal) => {
      clearTimeout(timer);
      if (failure) reject(failure);
      else if (code !== 0) reject(new Error(`ydotool failed: ${code ?? signal}: ${stderr.trim()}`));
      else resolve();
    });
  });
}
const copy = new ExclusiveCopy(runYdotool, message => console.error("[InputSynth]", message));
export function synthesizeWaylandCopy(stillValid: () => boolean): Promise<void> {
  const requested = Number(process.env.EE2_KEY_DELAY_MS ?? "20");
  const delay = Number.isFinite(requested) ? Math.max(10, Math.min(100, Math.round(requested))) : 20;
  return copy.run(stillValid, delay);
}
export function stopWaylandInput(): Promise<void> { return copy.stop(); }

export function keyTapByName(name: string) {
  if (WAYLAND) throw new Error("Only item copy synthesis is enabled on Wayland");
  const code = uiohookKey(name);
  if (code !== undefined) uIOhook.keyTap(code);
}
export function keyToggleByName(name: string, state: "down" | "up") {
  if (WAYLAND) throw new Error("Only item copy synthesis is enabled on Wayland");
  const code = uiohookKey(name);
  if (code !== undefined) uIOhook.keyToggle(code, state);
}
export function keyTapWithModsByName(name: string, modifiers: string[]) {
  if (WAYLAND) throw new Error("Only item copy synthesis is enabled on Wayland");
  const code = uiohookKey(name);
  if (code !== undefined) {
    const mods = modifiers.map(uiohookKey).filter((c): c is number => c !== undefined);
    uIOhook.keyTap(code, mods);
  }
}
export function keySequenceByName(names: string[]) {
  for (const name of names) keyTapByName(name);
}
