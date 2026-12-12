import { spawn, spawnSync, type ChildProcess } from "child_process";
import fs from "fs";
import path from "path";
import { getBinPath, getBundledEnv, getGuardedCommand } from "./BundledBins";
import type { Logger } from "../RemoteLogger";

// Own a private socket and daemon; never connect to an unrelated system daemon.
export class YdotooldManager {
  private child: ChildProcess | null = null;
  private dir: string | null = null;
  constructor(private logger: Logger) {}
  async start(): Promise<"started" | "no-uinput" | "spawn-failed"> {
    try { fs.accessSync("/dev/uinput", fs.constants.W_OK); }
    catch { return "no-uinput"; }
    try {
      const runtime = process.env.XDG_RUNTIME_DIR;
      if (!runtime) throw new Error("XDG_RUNTIME_DIR is not set");
      this.dir = fs.mkdtempSync(path.join(runtime, "ee2-"));
      const socket = path.join(this.dir, "ydotool.sock");
      process.env.YDOTOOL_SOCKET = socket;
      const command = getGuardedCommand("ydotoold", ["--socket-path", socket, "--socket-perm", "0600", "--mouse-off"]);
      const env = getBundledEnv();
      delete env.DISPLAY; // Native Wayland, no X11 xinput side process.
      const child = spawn(command.file, command.args, { stdio: ["ignore", "ignore", "pipe"], env });
      this.child = child;
      let failed = false;
      child.on("error", (e) => { failed = true; this.logger.write("error [ydotoold] " + e.message); });
      child.stderr?.on("data", (data: Buffer) => this.logger.write("debug [ydotoold] " + data.toString()));
      child.on("exit", () => { failed = true; });
      for (let i = 0; i < 50 && !failed; i++) {
        if (fs.existsSync(socket) && fs.statSync(socket).isSocket()) {
          const probe = spawnSync(getBinPath("ydotool"), ["debug"], { env: getBundledEnv(), timeout: 500, stdio: "ignore" });
          if (probe.status === 0 && !failed) {
            await new Promise((resolve) => setTimeout(resolve, 500));
            if (!failed) return "started";
          }
        }
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      throw new Error("private ydotoold socket failed readiness probe");
    } catch (e) {
      this.logger.write("error [ydotoold] " + String(e));
      this.stop();
      return "spawn-failed";
    }
  }
  stop() {
    this.child?.kill();
    this.child = null;
    if (this.dir) fs.rmSync(this.dir, { recursive: true, force: true });
    this.dir = null;
    delete process.env.YDOTOOL_SOCKET;
  }
}
