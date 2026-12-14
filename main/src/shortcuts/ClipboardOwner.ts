import { spawnSync } from "node:child_process";

// The background wl-copy owner inherits stderr after its launcher exits.
// Capturing that descriptor keeps spawnSync waiting until its timeout.
export function runClipboardOwner(
  executable: string,
  args: string[],
  text: string,
  env: NodeJS.ProcessEnv,
): void {
  const result = spawnSync(executable, args, {
    input: text,
    encoding: "utf-8",
    timeout: 500,
    env,
    stdio: ["pipe", "ignore", "inherit"],
  });
  if (result.error || result.status !== 0) {
    throw new Error("wl-copy failed: " +
      (result.error?.message ?? (result.signal ? "signal " + result.signal : "exit " + result.status)));
  }
}
