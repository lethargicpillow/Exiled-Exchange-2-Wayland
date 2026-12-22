import { app } from "electron";
import { EventEmitter } from "events";
import fs from "fs/promises";
import path from "path";
import * as dbus from "dbus-next";
import { debug } from "../debug";
import type { Logger } from "../RemoteLogger";
import type { ActiveWindowRole } from "./WaylandOverlayActivation";

import { randomUUID } from "crypto";
import { TrackerHealth, withDeadline, runVerified } from "./WaylandTrackerHealth";
import { buildKwinScript, WAYLAND_OVERLAY_TITLE } from "./WaylandKwinScript";
export { WAYLAND_OVERLAY_TITLE };
const SERVICE = "org.exiled.ExiledExchange2";
const OBJECT = "/Tracker";
const IFACE = "org.exiled.ExiledExchange2.Tracker";
const SCRIPT_NAME = "exiled-exchange-2-tracker";
const DBUS_TIMEOUT_MS = 2500;
const READY_TIMEOUT_MS = 900;
const WATCHDOG_MS = 5000;
const HEARTBEAT_MAX_SILENCE_MS = 16000;
const MAX_LOAD_ATTEMPTS = 3;
const RECOVERY_BACKOFF_MS = 15000;
const MANAGER_FALLBACK_COOLDOWN_MS = 60000;


export interface Bounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export function isKdeWayland(): boolean {
  return (
    process.platform === "linux" &&
    !!process.env.WAYLAND_DISPLAY &&
    !process.argv.includes("--ozone-platform=x11") &&
    (process.env.XDG_CURRENT_DESKTOP || "").toUpperCase().includes("KDE")
  );
}

export class WaylandTracker extends EventEmitter {
  private _bounds: Bounds | null = null;
  private _focused = false;
  private _present = false;
  private _cursor: { x: number; y: number } | null = null;
  private _shortcuts: string[] = [];
  // When pauseShortcuts() is called we stash the active list here and
  // reload the script with no registrations, so KWin stops grabbing
  // those keys at the compositor level. resumeShortcuts() restores.
  // While paused, setShortcuts updates this instead of triggering a
  // reload (we still want the new list applied -- just not until resume).
  private _pausedShortcuts: string[] | null = null;
  private bus: dbus.MessageBus | null = null;
  private scriptPath: string | null = null;
  private _startPromise: Promise<void> | null = null;
  private _kwinOwner: string | null = null;
  private _securityFailed = false;
  private _health = new TrackerHealth();
  private _watchdog: ReturnType<typeof setInterval> | null = null;
  private _checkingHealth = false;
  private _retryAfter = 0;
  private _managerRetryAfter = 0;
  private _loadRevision = 0;
  private _pendingLoads = 0;
  // Serializes script (re)loads. pause/resume/setShortcuts can fire in quick
  // succession (and a resume's PoE-activation can trigger another reload);
  // overlapping load+unload cycles race in KWin and corrupt the global
  // shortcut registration (Shift+Space stops firing after one open/close).
  private _loadChain: Promise<void> = Promise.resolve();
  // The last non-empty shortcut set actually applied, and whether we've purged
  // stale KGlobalAccel registrations once this process. Used to clear our
  // global-shortcut names only when the set changes (see _doLoadKwinScript).
  private _lastAppliedShortcuts: string[] | null = null;
  private _didInitialClear = false;
  private _disposing = false;
  private _disposePromise: Promise<void> | null = null;

  constructor(private logger: Logger) {
    super();
  }

  get bounds(): Bounds | null {
    return this._bounds;
  }

  get focused(): boolean {
    return this._focused;
  }

  get present(): boolean {
    return this._present;
  }

  get cursor(): { x: number; y: number } | null {
    return this._cursor;
  }

  async start(): Promise<void> {
    if (this._startPromise) {
      await this._startPromise;
      return;
    }
    this._startPromise = this._start();
    await this._startPromise;
  }

  private async _start(): Promise<void> {
    try {
      this.bus = dbus.sessionBus();
      debug("[WaylandTracker] connected to session bus");

      // The bus assigns unique sender names; never trust a callback's payload
      // as proof of compositor identity. Invalidate on KWin owner change.
      const bus = this.bus;
      let kwinOwner: string | undefined;
      let ownerChanged = false;
      bus.on("error", (error) => {
        kwinOwner = undefined;
        this._invalidateConnection("DBus connection: " + String(error));
      });
      bus.on("message", (msg) => {
        if (msg.sender === "org.freedesktop.DBus" &&
            msg.interface === "org.freedesktop.DBus" &&
            msg.member === "NameOwnerChanged" && msg.body?.[0] === "org.kde.KWin") {
          ownerChanged = true;
          kwinOwner = undefined;
          this._invalidateConnection("KWin owner changed");
        }
      });
      await withDeadline(bus.call(new dbus.Message({
        destination: "org.freedesktop.DBus", path: "/org/freedesktop/DBus",
        interface: "org.freedesktop.DBus", member: "AddMatch", signature: "s",
        body: ["type='signal',sender='org.freedesktop.DBus',interface='org.freedesktop.DBus',member='NameOwnerChanged',arg0='org.kde.KWin'"],
      })), DBUS_TIMEOUT_MS, "AddMatch");
      const ownerReply = await withDeadline(bus.call(new dbus.Message({
        destination: "org.freedesktop.DBus", path: "/org/freedesktop/DBus",
        interface: "org.freedesktop.DBus", member: "GetNameOwner", signature: "s",
        body: ["org.kde.KWin"],
      })), DBUS_TIMEOUT_MS, "GetNameOwner");
      const owner = ownerReply?.body?.[0];
      if (this._securityFailed || ownerChanged || typeof owner !== "string" || !owner.startsWith(":")) throw new Error("Cannot establish KWin owner");
      kwinOwner = owner;
      this._kwinOwner = owner;
      bus.addMethodHandler((msg: dbus.Message) => {
        if (msg.path !== OBJECT) return false;
        if (kwinOwner && msg.sender === kwinOwner) return false;
        // dbus-next 0.10.2 declarations incorrectly type newError's first
        // parameter as string; runtime expects the original Message.
        bus.send(dbus.Message.newError(msg as unknown as string, "org.freedesktop.DBus.Error.AccessDenied", "KWin sender required"));
        return true;
      });

      // DO_NOT_QUEUE: do not activate a stale second service later.
      const result = await withDeadline(bus.requestName(SERVICE, 4), DBUS_TIMEOUT_MS, "requestName");
      if (result !== 1 && result !== 4) throw new Error("Tracker service already owned");
      debug("[WaylandTracker] acquired service name", SERVICE);

      // Create the interface
      const iface = this._createInterface();
      this.bus.export(OBJECT, iface);
      debug("[WaylandTracker] exported DBus interface");

      // Write and load the KWin script
      this.scriptPath = path.join(
        app.getPath("userData"),
        "kwin-poe-tracker.js",
      );
      await this._loadKwinScript(this._shortcuts);

      if (!this._disposing && !this._securityFailed) {
        this._watchdog = setInterval(() => {
          void this._checkHealth();
        }, WATCHDOG_MS);
        this._watchdog.unref();
        this.logger.write(this._health.isReady
          ? "info [WaylandTracker] started successfully"
          : "warn [WaylandTracker] initial tracker failed; watchdog will retry");
      }
    } catch (err) {
      const msg = (err as Error).message;
      this.logger.write(`error [WaylandTracker] failed to start: ${msg}`);
      console.error("[WaylandTracker] start error:", err);
    }
  }

  private _createInterface(): InstanceType<typeof dbus.interface.Interface> {
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const tracker = this;

    // dbus-next uses a class-based approach: subclass Interface, define
    // methods as class members, then use configureMembers to declare their
    // DBus signatures.
    class TrackerInterface extends dbus.interface.Interface {
      Geometry(generation: string, x: number, y: number, w: number, h: number) {
        if (!tracker._accept(generation)) return;
        tracker._bounds = { x, y, width: w, height: h };
        tracker.emit("geometry", tracker._bounds);
        debug("[WaylandTracker] Geometry", tracker._bounds);
      }

      ActiveWindow(generation: string, role: string, snapshot: boolean) {
        if (!tracker._accept(generation) || (role !== "game" && role !== "overlay" && role !== "other")) return;
        tracker.emit("active-window", role as ActiveWindowRole, snapshot);
        debug("[WaylandTracker] active window", role, { snapshot });
      }

      Focus(generation: string, focused: boolean) {
        if (!tracker._accept(generation)) return;
        tracker._focused = focused;
        tracker.emit("focus", focused);
        debug("[WaylandTracker] Focus", focused);
      }

      Present(generation: string, present: boolean) {
        if (!tracker._accept(generation)) return;
        tracker._present = present;
        tracker.emit("present", present);
        debug("[WaylandTracker] Present", present);
      }

      Hello(generation: string, phase: string) {
        if (tracker._disposing || tracker._securityFailed || !tracker._health.isCurrent(generation)) return;
        if (phase === "ready" || phase === "ready-no-heartbeat") {
          if (tracker._health.markReady(generation, phase === "ready", performance.now())) {
            tracker.logger.write(`info [WaylandTracker] generation ${generation} ${phase}`);
          }
        } else {
          tracker.logger.write(`info [WaylandTracker] generation ${generation}: ${phase}`);
        }
      }

      Heartbeat(generation: string) {
        if (!tracker._accept(generation)) return;
        if (tracker._health.heartbeat(generation, performance.now())) {
          debug("[WaylandTracker] heartbeat", generation);
        }
      }

      Hotkey(generation: string, shortcut: string) {
        if (!tracker._accept(generation)) return;
        debug("[WaylandTracker] Hotkey", shortcut);
        tracker.emit("hotkey", shortcut);
      }

      CursorPos(generation: string, x: number, y: number) {
        if (!tracker._accept(generation)) return;
        tracker._cursor = { x, y };
        // Don't emit event for every cursor move -- callers poll via getter
      }
    }

    TrackerInterface.configureMembers({
      methods: {
        Geometry: { inSignature: "siiii", outSignature: "" },
        ActiveWindow: { inSignature: "ssb", outSignature: "" },
        Focus: { inSignature: "sb", outSignature: "" },
        Present: { inSignature: "sb", outSignature: "" },
        Hello: { inSignature: "ss", outSignature: "" },
        Heartbeat: { inSignature: "s", outSignature: "" },
        Hotkey: { inSignature: "ss", outSignature: "" },
        CursorPos: { inSignature: "sii", outSignature: "" },
      },
    });

    return new TrackerInterface(IFACE);
  }

  private _accept(generation: string) {
    return !this._disposing && !this._securityFailed && this._health.accepts(generation);
  }

  private _invalidateConnection(reason: string) {
    this._securityFailed = true;
    this._kwinOwner = null;
    this._health.invalidate();
    if (this._watchdog) clearInterval(this._watchdog);
    this._watchdog = null;
    this._focused = false;
    this._cursor = null;
    this.emit("focus", false);
    this.logger.write(`error [WaylandTracker] ${reason}; restart EE2`);
  }

  // Send only to the pinned unique owner, not a replacement of the compositor.
  private _kwinCall(member: string, signature = "", body: unknown[] = [], scriptId?: number) {
    if (!this.bus || !this._kwinOwner) throw new Error("KWin connection unavailable");
    return withDeadline(this.bus.call(new dbus.Message({
      destination: this._kwinOwner,
      path: scriptId === undefined ? "/Scripting" : `/Scripting/Script${scriptId}`,
      interface: scriptId === undefined ? "org.kde.kwin.Scripting" : "org.kde.kwin.Script",
      member, signature, body,
    })), DBUS_TIMEOUT_MS, `KWin ${member}`);
  }

  private async _isScriptLoaded() {
    const reply = await this._kwinCall("isScriptLoaded", "s", [SCRIPT_NAME]);
    if (typeof reply?.body?.[0] !== "boolean") throw new Error("Invalid isScriptLoaded reply");
    return reply.body[0];
  }

  private async _checkHealth() {
    if (this._disposing || this._securityFailed || this._checkingHealth || this._pendingLoads ||
        performance.now() < this._retryAfter) return;
    this._checkingHealth = true;
    const revision = this._loadRevision;
    try {
      let reason = this._health.failure(performance.now(), HEARTBEAT_MAX_SILENCE_MS);
      if (!reason) {
        try {
          if (!await this._isScriptLoaded()) reason = "script no longer loaded";
        } catch (error) {
          debug("[WaylandTracker] watchdog query failed:", String(error));
          // A healthy heartbeat still proves our script is live. A failed
          // loaded-state check must not by itself cause a reload storm.
          if (!this._health.hasHeartbeat) reason = "cannot verify loaded state";
        }
      }
      if (!reason || this._disposing || this._securityFailed || this._pendingLoads ||
          revision !== this._loadRevision) return;
      this.logger.write(`warn [WaylandTracker] watchdog recovery: ${reason}`);
      // Tracking is untrusted until a fresh inventory arrives. In-flight input
      // transactions must not rely on an obsolete true focus value.
      this._health.invalidate();
      this._cursor = null;
      if (this._focused) {
        this._focused = false;
        this.emit("focus", false);
      }
      // A watchdog recovery is not a request to change user focus or reopen
      // the overlay. Respect whether compositor shortcuts are currently paused.
      await this._loadKwinScript(this._pausedShortcuts === null ? this._shortcuts : []);
    } catch (error) {
      this.logger.write("error [WaylandTracker] watchdog: " + String(error));
      this._retryAfter = performance.now() + RECOVERY_BACKOFF_MS;
    } finally {
      this._checkingHealth = false;
    }
  }

  private async _loadKwinScript(
    shortcuts: string[],
    activatePoe = false,
    activateOverlay = false,
  ): Promise<void> {
    if (this._disposing || this._securityFailed) return;
    // Serialize all reloads, including recovery. Skip requests superseded
    // while waiting; only the newest desired shortcut state should be applied.
    const revision = ++this._loadRevision;
    this._pendingLoads++;
    const next = this._loadChain.catch(() => {}).then(async () => {
      if (!this._disposing && !this._securityFailed && revision === this._loadRevision) {
        await this._doLoadKwinScript(shortcuts, activatePoe, activateOverlay, revision);
      }
    }).finally(() => { this._pendingLoads--; });
    this._loadChain = next.catch(() => {});
    await next;
  }

  private async _doLoadKwinScript(
    shortcuts: string[],
    activatePoe: boolean,
    activateOverlay: boolean,
    revision: number,
  ): Promise<void> {
    const scriptPath = this.scriptPath;
    if (!scriptPath || !this.bus) return;
    const current = () => !this._disposing && !this._securityFailed && this._loadRevision === revision;
    let usedManagerFallback = false;
    for (let attempt = 1; attempt <= MAX_LOAD_ATTEMPTS && current(); attempt++) {
      const generation = randomUUID();
      this._health.invalidate();
      this._cursor = null;
      try {
        await this._unloadKwinScript();
        // unloadScript schedules deletion. Never load a replacement until
        // the name is actually gone; a failed check is not "unloaded".
        let unloaded = false;
        for (let i = 0; i < 40 && current(); i++) {
          if (!await this._isScriptLoaded()) { unloaded = true; break; }
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
        if (!current()) return;
        if (!unloaded) throw new Error("previous tracker still loaded");

        // Preserve the established KGlobalAccel cleanup and key names.
        const setChanged = JSON.stringify(shortcuts) !== JSON.stringify(this._lastAppliedShortcuts);
        if (!this._didInitialClear || (shortcuts.length > 0 && setChanged)) {
          await this._clearPriorShortcuts();
          this._didInitialClear = true;
          if (shortcuts.length > 0) this._lastAppliedShortcuts = shortcuts.slice();
        }
        if (!current()) return;

        this._health.begin(generation);
        // Retrying a failed initialization must not replay forced window
        // activation: that request may already have taken effect.
        await fs.writeFile(scriptPath, buildKwinScript(
          shortcuts, attempt === 1 && activatePoe, attempt === 1 && activateOverlay, generation,
        ), "utf-8");
        if (!current()) return;
        const reply = await this._kwinCall("loadScript", "ss", [scriptPath, SCRIPT_NAME]);
        const id = reply?.body?.[0];
        if (!current()) return;
        if (typeof id !== "number" || !Number.isInteger(id) || id < 0) {
          throw new Error("invalid KWin script id: " + String(id));
        }
        this.logger.write(`info [WaylandTracker] load attempt ${attempt}/${MAX_LOAD_ATTEMPTS} id=${id} generation=${generation} shortcuts=${shortcuts.length}`);
        const ready = await runVerified({
          run: () => this._kwinCall("run", "", [], id),
          waitReady: () => this._health.waitReady(generation, READY_TIMEOUT_MS),
          canContinue: current,
          onFailure: (message) => this.logger.write(`warn [WaylandTracker] id=${id} generation=${generation}: ${message}`),
          startManager: usedManagerFallback || performance.now() < this._managerRetryAfter ||
            (attempt === 1 && (activatePoe || activateOverlay)) ? undefined : () => {
            usedManagerFallback = true;
            this._managerRetryAfter = performance.now() + MANAGER_FALLBACK_COOLDOWN_MS;
            this.logger.write("warn [WaylandTracker] trying KWin manager start after missing ready handshake");
            return this._kwinCall("start");
          },
        });
        if (!current()) return;
        if (!ready) throw new Error("missing generation-specific ready acknowledgement");
        this._retryAfter = 0;
        debug("[WaylandTracker] tracker verified", generation, id);
        return;
      } catch (error) {
        this._health.invalidate();
        this.logger.write(`warn [WaylandTracker] attempt ${attempt} failed: ${String(error)}`);
        if (attempt < MAX_LOAD_ATTEMPTS && current()) {
          await new Promise((resolve) => setTimeout(resolve, 150 * attempt));
        }
      }
    }
    if (!current()) return;
    // Failed closed: no stale cursor or focus authorization, and try to
    // release global compositor hotkeys. Do not invent a game-close event.
    this._health.invalidate();
    this._retryAfter = performance.now() + RECOVERY_BACKOFF_MS;
    await this._unloadKwinScript();
    if (!current()) return;
    this._focused = false;
    this._cursor = null;
    this.emit("focus", false);
    this.logger.write("error [WaylandTracker] tracker unavailable; watchdog will retry");
  }

  private async _unloadKwinScript(): Promise<void> {
    // Cleanup by name, never by possibly reused numeric script id.
    if (!this.bus || !this._kwinOwner) return;
    try {
      await this._kwinCall("unloadScript", "s", [SCRIPT_NAME]);
      debug("[WaylandTracker] requested KWin script unload");
    } catch (error) {
      debug("[WaylandTracker] unload error:", String(error));
    }
  }

  private async _clearPriorShortcuts(): Promise<void> {
    if (!this.bus) return;

    try {
      const kgaObj = await withDeadline(this.bus.getProxyObject(
        "org.kde.kglobalaccel",
        "/kglobalaccel",
      ), DBUS_TIMEOUT_MS, "KGlobalAccel proxy");
      const kga = kgaObj.getInterface("org.kde.KGlobalAccel");

      // Unregister our deterministic action names (exiled-exchange-2-hk-0..N).
      // KGlobalAccel keys are persisted per action NAME and survive across
      // reloads/restarts; if a name is later reused for a different shortcut,
      // the stale key stays bound to it (see _doLoadKwinScript for the symptom).
      // Removing the names makes the next registration assign keys cleanly.
      // We unregister a fixed, generous range rather than enumerating, because
      // allActionsForComponent() takes an actionId list (not a component name)
      // and threw on this KDE version; unregister(component, name) is reliable.
      const CLEAR_RANGE = 48;
      const unregs: Array<Promise<unknown>> = [];
      for (let i = 0; i < CLEAR_RANGE; i++) {
        unregs.push(
          Promise.resolve(
            kga.unregister("kwin", `exiled-exchange-2-hk-${i}`),
          ).catch(() => {}),
        );
      }
      await withDeadline(Promise.all(unregs), DBUS_TIMEOUT_MS, "KGlobalAccel unregister");
      debug("[WaylandTracker] cleared stale KGlobalAccel shortcut names");
    } catch (err) {
      debug(
        "[WaylandTracker] clearPriorShortcuts error (non-fatal):",
        (err as Error).message,
      );
    }
  }

  async setShortcuts(shortcuts: string[]): Promise<void> {
    // Wait for start() to complete before doing anything
    if (this._startPromise) await this._startPromise;
    if (this._disposing) return;

    if (this._pausedShortcuts !== null) {
      // Paused: stash the new list for when we resume
      this._pausedShortcuts = shortcuts;
      this._shortcuts = shortcuts;
      return;
    }

    if (JSON.stringify(this._shortcuts) === JSON.stringify(shortcuts)) return;
    this._shortcuts = shortcuts;
    await this._loadKwinScript(shortcuts);
  }

  async pauseShortcuts(): Promise<void> {
    if (this._disposing || this._pausedShortcuts !== null) return; // already paused
    this._pausedShortcuts = this._shortcuts;
    debug("[WaylandTracker] pausing shortcuts");
    await this._loadKwinScript([], false, true);
  }

  async resumeShortcuts(activatePoe = true): Promise<void> {
    if (this._disposing || this._pausedShortcuts === null) return; // not paused
    const shortcuts = this._pausedShortcuts;
    this._pausedShortcuts = null;
    debug("[WaylandTracker] resuming shortcuts");
    await this._loadKwinScript(shortcuts, activatePoe);
  }

  async abandonOverlay(): Promise<void> {
    if (this._disposing || this._pausedShortcuts === null) return;
    this._pausedShortcuts = null;
    this._shortcuts = [];
    await this._loadKwinScript([]);
  }

  onHotkey(cb: (shortcut: string) => void): void {
    this.on("hotkey", cb);
  }

  // Tear down on app quit. Unload the KWin tracker script so the global
  // shortcuts it registered (Ctrl+D, Shift+Space, ...) are no longer
  // grabbed once we exit, and drop our stale KGlobalAccel action names.
  dispose(): Promise<void> {
    if (this._disposePromise) return this._disposePromise;
    this._disposing = true;
    this._health.invalidate();
    if (this._watchdog) clearInterval(this._watchdog);
    this._watchdog = null;
    this._disposePromise = this._dispose();
    return this._disposePromise;
  }

  private async _dispose(): Promise<void> {
    const startedAt = performance.now();
    // Cancel queued loads, allow the one already executing to settle, then
    // unload by name even if a load returned after shutdown began.
    await this._startPromise?.catch(() => {});
    await this._loadChain.catch(() => {});
    debug("[Shutdown] KWin queue drained", { elapsedMs: Math.round(performance.now() - startedAt) });
    await this._unloadKwinScript();
    debug("[Shutdown] KWin unload requested", { elapsedMs: Math.round(performance.now() - startedAt) });
    await this._clearPriorShortcuts();
    this.bus?.disconnect();
    debug("[Shutdown] KWin cleanup complete", { elapsedMs: Math.round(performance.now() - startedAt) });
  }
}
