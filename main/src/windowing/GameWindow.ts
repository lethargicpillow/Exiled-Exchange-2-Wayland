import { app, type BrowserWindow, type Rectangle } from "electron";
import { EventEmitter } from "events";
import { OverlayController, AttachEvent } from "electron-overlay-window";
import { WaylandTracker, isKdeWayland, Bounds } from "./WaylandTracker";
import { debug } from "../debug";
import type { Logger } from "../RemoteLogger";
import type { ActiveWindowRole } from "./WaylandOverlayActivation";

export interface GameWindow {
  on: (event: "active-change", listener: (isActive: boolean) => void) => this;
}

const ZERO_BOUNDS: Rectangle = { x: 0, y: 0, width: 0, height: 0 };

// When PoE2's window closes, wait this long before quitting EE2. PoE2
// destroys+recreates its window when you apply video settings (borderless
// toggle, resolution change), which fires close then re-appears; a
// re-appearance within this window cancels the quit.
const GAME_CLOSE_QUIT_DELAY = 1500;

export class GameWindow extends EventEmitter {
  private _isActive = false;
  private _isTracking = false;
  private _trackedWindow: BrowserWindow | undefined;
  private _waylandTracker: WaylandTracker | null = null;
  private _attachCbs: Array<(hasAccess: boolean | undefined) => void> = [];
  // Auto-quit-on-game-close bookkeeping (Wayland only).
  private _sawGame = false;
  private _quitTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private logger?: Logger) {
    super();
    const kdeWayland = isKdeWayland();
    debug(
      `[GameWindow] isKdeWayland=${kdeWayland} ` +
        `WAYLAND_DISPLAY=${process.env.WAYLAND_DISPLAY ?? "<unset>"} ` +
        `XDG_CURRENT_DESKTOP=${process.env.XDG_CURRENT_DESKTOP ?? "<unset>"}`,
    );
    if (kdeWayland && this.logger) {
      this._waylandTracker = new WaylandTracker(this.logger);
      this.logger.write(
        "info [GameWindow] KDE Wayland detected, using WaylandTracker backend",
      );
    }
  }

  get bounds(): Rectangle {
    if (this._waylandTracker) {
      return this._waylandTracker.bounds ?? ZERO_BOUNDS;
    }
    return OverlayController.targetBounds;
  }

  get isActive() {
    return this._isActive;
  }

  set isActive(active: boolean) {
    if (this.isActive !== active) {
      this._isActive = active;
      this.emit("active-change", this._isActive);
    }
  }

  get uiSidebarWidth() {
    // sidebar is 370px at 800x600
    const ratio = 370 / 600;
    return Math.round(this.bounds.height * ratio);
  }

  attach(window: BrowserWindow | undefined, title: string) {
    if (this._isTracking) return;
    this._isTracking = true;
    this._trackedWindow = window;

    if (this._waylandTracker) {
      debug(`[GameWindow] attach() title="${title}", starting WaylandTracker`);
      // electron-overlay-window normally handles initial show, click-through,
      // and alwaysOnTop in its attachByTitle path. We do them explicitly here.
      window?.setIgnoreMouseEvents(true);
      window?.hide();

      this._waylandTracker.on("focus", (focused: boolean) => {
        debug(`[GameWindow] wayland focus=${focused}`);
        this.isActive = focused;
      });

      this._waylandTracker.on("present", (present: boolean) => {
        debug(`[GameWindow] wayland present=${present}`);
        if (present) {
          this._sawGame = true;
          if (this._quitTimer) {
            // PoE2 came back (e.g. window recreated on a video-settings
            // change). Cancel the pending quit and restore the overlay
            // we hid below.
            clearTimeout(this._quitTimer);
            this._quitTimer = null;
            const w = this._trackedWindow;
            if (w && !w.isDestroyed() && !w.isVisible()) {
              w.hide();
            }
          }
          return;
        }
        // present === false: PoE2's window closed. Ignore if we never saw
        // the game this session, or a quit is already pending.
        if (!this._sawGame || this._quitTimer) return;
        // Stop blocking clicks on other apps immediately: drop the overlay
        // to click-through and hide it. Then quit after a short debounce so
        // a window *re-creation* doesn't kill us (present=true cancels it).
        const w = this._trackedWindow;
        if (w && !w.isDestroyed()) {
          w.setIgnoreMouseEvents(true);
          w.setFocusable(false);
          w.setAlwaysOnTop(false);
          w.hide();
        }
        this.isActive = false;
        this.logger?.write(
          "info [GameWindow] PoE2 closed; auto-quitting EE2 shortly",
        );
        this._quitTimer = setTimeout(() => {
          this._quitTimer = null;
          this.logger?.write("info [GameWindow] PoE2 gone; quitting EE2");
          app.quit();
        }, GAME_CLOSE_QUIT_DELAY);
      });

      this._waylandTracker.on("geometry", (bounds: Bounds) => {
        // Resize overlay to match PoE2 window
        if (window && !window.isDestroyed()) {
          window.setBounds({
            x: bounds.x,
            y: bounds.y,
            width: bounds.width,
            height: bounds.height,
          });
        }
      });

      this._waylandTracker.start().then(() => {
        debug("[GameWindow] WaylandTracker started");
        // Fire attach callbacks -- on Wayland we always have access
        for (const cb of this._attachCbs) {
          // eslint-disable-next-line n/no-callback-literal
          cb(true);
        }
      });
    } else {
      OverlayController.events.on("focus", () => {
        this.isActive = true;
      });
      OverlayController.events.on("blur", () => {
        this.isActive = false;
      });
      OverlayController.attachByTitle(window, title, {
        hasTitleBarOnMac: true,
      });
    }
  }

  onAttach(cb: (hasAccess: boolean | undefined) => void) {
    if (this._waylandTracker) {
      this._attachCbs.push(cb);
    } else {
      OverlayController.events.on("attach", (e: AttachEvent) => {
        cb(e.hasAccess);
      });
    }
  }

  screenshot() {
    if (this._waylandTracker) {
      // Screenshot is only used by the win32-gated heist OCR feature.
      // Return empty buffer on Wayland.
      return Buffer.alloc(0);
    }
    return OverlayController.screenshot();
  }

  // --- Wayland-specific focus management ---
  // Called by OverlayWindow to activate/deactivate the overlay

  activateOverlay() {
    if (this._waylandTracker && this._trackedWindow) {
      // Make the overlay interactable: focusable + clickable
      this._trackedWindow.setFocusable(true);
      this._trackedWindow.setIgnoreMouseEvents(false);
      this._trackedWindow.focus();
      debug("[GameWindow] activateOverlay (wayland)");
    } else {
      OverlayController.activateOverlay();
    }
  }

  focusTarget() {
    if (this._waylandTracker && this._trackedWindow) {
      // Return to click-through overlay mode
      this._trackedWindow.setIgnoreMouseEvents(true);
      this._trackedWindow.hide();
      debug("[GameWindow] focusTarget (wayland)");
    } else {
      OverlayController.focusTarget();
    }
  }

  // --- Wayland-specific shortcut/hotkey/cursor APIs ---

  async setShortcuts(shortcuts: string[]): Promise<void> {
    if (this._waylandTracker) {
      await this._waylandTracker.setShortcuts(shortcuts);
    }
  }

  onHotkey(cb: (shortcut: string) => void) {
    if (this._waylandTracker) {
      this._waylandTracker.onHotkey(cb);
    }
  }

  getCursorPoint(): { x: number; y: number } | null {
    if (this._waylandTracker) {
      return this._waylandTracker.cursor;
    }
    return null;
  }

  async pauseShortcuts(): Promise<void> {
    if (this._waylandTracker) {
      await this._waylandTracker.pauseShortcuts();
    }
  }

  onWaylandActiveWindow(cb: (role: ActiveWindowRole, snapshot: boolean) => void) {
    this._waylandTracker?.on("active-window", cb);
  }

  async resumeShortcuts(activatePoe = true): Promise<void> {
    if (this._waylandTracker) {
      await this._waylandTracker.resumeShortcuts(activatePoe);
    }
  }

  async abandonOverlay(): Promise<void> {
    await this._waylandTracker?.abandonOverlay();
  }

  get isWayland(): boolean {
    return this._waylandTracker !== null;
  }

  // Called on app quit: cancel any pending auto-quit timer and tear down
  // the KWin tracker script so its registered global shortcuts stop being
  // grabbed compositor-wide once EE2 is gone.
  async dispose(): Promise<void> {
    if (this._quitTimer) {
      clearTimeout(this._quitTimer);
      this._quitTimer = null;
    }
    if (this._waylandTracker) {
      const cleanup = this._waylandTracker.dispose();
      this.isActive = false;
      if (this._trackedWindow && !this._trackedWindow.isDestroyed()) {
        this._trackedWindow.setIgnoreMouseEvents(true);
        this._trackedWindow.hide();
      }
      await cleanup;
    }
  }
}
