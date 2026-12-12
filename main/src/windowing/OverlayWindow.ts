import path from "path";
import { BrowserWindow, dialog, shell, Menu } from "electron";
import { OVERLAY_WINDOW_OPTS } from "electron-overlay-window";
import type { ServerEvents } from "../server";
import type { Logger } from "../RemoteLogger";
import type { GameWindow } from "./GameWindow";
import { WAYLAND_OVERLAY_TITLE } from "./WaylandTracker";
import { debug } from "../debug";
import { clientUrl } from "../LocalAccess";
import { observeActivation, type ActivationState } from "./WaylandOverlayActivation";

export class OverlayWindow {
  public isInteractable = false;
  public wasUsedRecently = true;
  private window?: BrowserWindow;
  private overlayKey: string = "Shift + Space";
  private isOverlayKeyUsed = false;
  private shouldShowOverlay = true;
  private hideOverlayOnBlur = false;
  private activation: ActivationState = "closed";
  private activationTimer?: ReturnType<typeof setTimeout>;

  constructor(
    private server: ServerEvents,
    private logger: Logger,
    private poeWindow: GameWindow,
  ) {
    this.server.onEventAnyClient(
      "OVERLAY->MAIN::focus-game",
      this.assertGameActive,
    );
    this.poeWindow.on("active-change", this.handlePoeWindowActiveChange);
    this.poeWindow.onWaylandActiveWindow((role, snapshot) => {
      const previous = this.activation;
      this.activation = observeActivation(previous, role, snapshot);
      if (previous === this.activation) return;
      debug("[Overlay] activation", previous, "->", this.activation, role, { snapshot });
      if (this.activation === "open") {
        clearTimeout(this.activationTimer);
        return;
      }
      if (this.activation === "closed") {
        this.dismissWaylandOverlay(role === "game" ? "game" : "other");
      }
    });
    this.poeWindow.onAttach(this.handleOverlayAttached);

    this.server.onEventAnyClient("CLIENT->MAIN::used-recently", (e) => {
      this.wasUsedRecently = e.isOverlay;
    });

    if (process.argv.includes("--no-overlay")) return;

    this.server.onEventAnyClient("OVERLAY->MAIN::render-state", (e) => {
      this.shouldShowOverlay = e.shouldShow;
      this.syncWindowVisibility();
    });

    // On KDE Wayland, electron-overlay-window's default Linux options leave
    // the BrowserWindow focusable + with shadow + in taskbar. KWin appears
    // to treat such windows as normal app windows and skips compositing
    // them entirely when setIgnoreMouseEvents(true) is set. Match the
    // settings the standalone wayland-probe used (which DID render visibly
    // with click-through enabled) -- focusable:false, skipTaskbar:true,
    // hasShadow:false.
    const isLinux = this.poeWindow.isWayland;
    this.window = new BrowserWindow({
      icon: path.join(__dirname, process.env.STATIC!, "icon.png"),
      ...OVERLAY_WINDOW_OPTS,
      ...(isLinux
        ? {
            title: WAYLAND_OVERLAY_TITLE,
            show: false,
            focusable: true,
            skipTaskbar: true,
            hasShadow: false,
          }
        : {}),
      width: 800,
      height: 600,
      webPreferences: {
        allowRunningInsecureContent: false,
        webviewTag: true,
        spellcheck: false,
        // Keep the hidden overlay renderer responsive to the item IPC event.
        ...(isLinux ? { backgroundThrottling: process.env.EE2_BACKGROUND_THROTTLING === "1" } : {}),
      },
    });

    this.window.setMenu(
      Menu.buildFromTemplate([
        { role: "editMenu" },
        { role: "reload" },
        { role: "toggleDevTools" },
      ]),
    );

    if (isLinux) {
      this.window.on("page-title-updated", (event) => event.preventDefault());
      this.window.setTitle(WAYLAND_OVERLAY_TITLE);
      this.window.on("show", () => debug("[Overlay] native show"));
      this.window.on("focus", () => debug("[Overlay] native focus"));
      this.window.on("blur", () => debug("[Overlay] native blur"));
    }

    this.window.webContents.on("before-input-event", this.handleExtraCommands);
    this.window.webContents.on(
      "did-attach-webview",
      (_, webviewWebContents) => {
        webviewWebContents.on("before-input-event", this.handleExtraCommands);
      },
    );

    this.window.webContents.setWindowOpenHandler((details) => {
      shell.openExternal(details.url);
      return { action: "deny" };
    });

    // Surface renderer-side warnings/errors into the main log so they are
    // diagnosable without attaching devtools. The console-message signature
    // differs across Electron versions: old = (event, level, message, line,
    // sourceId); new (Electron 36+) = (details) with {level, message,
    // lineNumber, sourceId}. Handle both.
    this.window.webContents.on("console-message", (...args: any[]) => {
      let level: any, message: string, line: any, sourceId: any;
      if (args.length === 1 && args[0] && typeof args[0] === "object") {
        ({ level, message, lineNumber: line, sourceId } = args[0]);
      } else {
        [, level, message, line, sourceId] = args;
      }
      if (typeof message === "string" && message.startsWith("[EE2 latency]")) {
        debug("[Renderer]", message);
        return;
      }
      const isErr =
        level === "error" || level === "warning" || level === 2 || level === 3;
      if (isErr) {
        // Never forward process-lifetime capability tokens in URLs or stacks.
        const redact = (value: unknown) => String(value).replace(/((?:ee2-session|session)=)[a-f0-9]{64}/gi, "$1[redacted]");
        this.logger.write(
          `error [renderer:${level}] ${redact(message)} (${redact(sourceId)}:${line})`,
        );
      }
    });
  }

  loadAppPage(port: number) {
    const url = clientUrl(port, this.window ? "overlay" : "browser");

    if (!this.window) {
      shell.openExternal(url);
      return;
    }

    if (process.env.VITE_DEV_SERVER_URL) {
      this.window.loadURL(url);
      this.window.webContents.openDevTools({ mode: "detach", activate: false });
    } else {
      this.window.loadURL(url);
    }
  }

  assertOverlayActive = () => {
    if (this.isInteractable) return;
    if (this.poeWindow.isWayland) {
      if (!this.window) return;
      this.activation = "opening";
      this.isInteractable = true;
      // Real game focus is owned by KWin. Do not synthesize a false focus
      // transition while Electron is still mapping the new overlay surface.
      this.publishFocus(false);
      this.activationTimer = setTimeout(() => {
        if (this.activation !== "opening") return;
        this.logger.write("warn [Overlay] compositor activation timed out");
        this.dismissWaylandOverlay(this.poeWindow.isActive ? "game" : "other");
      }, 2000);
      debug("[Overlay] show requested");
      this.showOverlay();
      this.poeWindow.activateOverlay();
      void this.poeWindow.pauseShortcuts().catch((error) => {
        this.logger.write("error [Overlay] pause failed: " + String(error));
      });
      return;
    }
    this.isInteractable = true;
    this.showOverlay();
    this.poeWindow.activateOverlay();
    this.poeWindow.isActive = false;
    void this.poeWindow.pauseShortcuts();
  };

  assertGameActive = () => {
    if (this.poeWindow.isWayland) {
      if (this.isInteractable) this.dismissWaylandOverlay("explicit");
      return;
    }
    if (this.isInteractable) {
      this.isInteractable = false;
      this.poeWindow.focusTarget();
      if (!this.poeWindow.isWayland) this.poeWindow.isActive = true;
      else this.publishFocus(this.poeWindow.isActive);
      void this.poeWindow.resumeShortcuts();
      this.syncWindowVisibility();
    }
  };

  private dismissWaylandOverlay(reason: "game" | "other" | "explicit") {
    clearTimeout(this.activationTimer);
    this.activation = "closed";
    this.isInteractable = false;
    debug("[Overlay] dismiss", reason);
    this.poeWindow.focusTarget();
    this.publishFocus(reason === "game" || this.poeWindow.isActive);
    if (reason === "other") {
      void this.poeWindow.abandonOverlay();
    } else {
      void this.poeWindow.resumeShortcuts(reason === "explicit");
    }
    this.syncWindowVisibility();
  }

  toggleActiveState = () => {
    this.isOverlayKeyUsed = true;
    if (this.isInteractable) {
      this.assertGameActive();
    } else {
      this.assertOverlayActive();
    }
  };

  updateOpts(overlayKey: string, windowTitle: string, hideOverlayOnBlur: boolean) {
    this.overlayKey = overlayKey;
    this.hideOverlayOnBlur = hideOverlayOnBlur;
    this.poeWindow.attach(this.window, windowTitle);
    this.syncWindowVisibility();
  }

  private handleExtraCommands = (
    event: Electron.Event,
    input: Electron.Input,
  ) => {
    if (input.type !== "keyDown") return;

    let { code, control: ctrlKey, shift: shiftKey, alt: altKey } = input;

    if (code.startsWith("Key")) {
      code = code.slice("Key".length);
    } else if (code.startsWith("Digit")) {
      code = code.slice("Digit".length);
    }

    if (shiftKey && altKey) code = `Shift + Alt + ${code}`;
    else if (ctrlKey && shiftKey) code = `Ctrl + Shift + ${code}`;
    else if (ctrlKey && altKey) code = `Ctrl + Alt + ${code}`;
    else if (altKey) code = `Alt + ${code}`;
    else if (ctrlKey) code = `Ctrl + ${code}`;
    else if (shiftKey) code = `Shift + ${code}`;

    switch (code) {
      case "Escape":
      case "Ctrl + W": {
        event.preventDefault();
        process.nextTick(this.assertGameActive);
        break;
      }
      case this.overlayKey: {
        event.preventDefault();
        process.nextTick(this.toggleActiveState);
        break;
      }
    }
  };

  private handleOverlayAttached = (hasAccess?: boolean) => {
    if (hasAccess === false) {
      this.logger.write(
        "error [Overlay] PoE2 is running with administrator rights",
      );

      dialog.showErrorBox(
        "PoE2 window - No access",
        // ----------------------
        "Path of Exile 2 is running with administrator rights.\n" +
          "\n" +
          "You need to restart Exiled Exchange 2 with administrator rights.",
      );
    } else {
      this.server.sendEventTo("broadcast", {
        name: "MAIN->OVERLAY::overlay-attached",
        payload: undefined,
      });
    }
    this.syncWindowVisibility();
  };

  private handlePoeWindowActiveChange = (isActive: boolean) => {
    if (this.poeWindow.isWayland && this.isInteractable) {
      // Only a compositor role transition (not a raw game focus snapshot)
      // can dismiss a Wayland overlay.
      return;
    }
    if (isActive && this.isInteractable) {
      this.isInteractable = false;
      if (this.poeWindow.isWayland) this.poeWindow.focusTarget();
      void this.poeWindow.resumeShortcuts();
    }
    this.publishFocus(isActive);
    this.syncWindowVisibility();
  };

  private publishFocus(isActive: boolean) {
    debug("[Overlay] focus", { game: isActive, overlay: this.isInteractable });
    this.server.sendEventTo("broadcast", {
      name: "MAIN->OVERLAY::focus-change",
      payload: {
        game: isActive,
        overlay: this.isInteractable,
        usingHotkey: this.isOverlayKeyUsed,
      },
    });
    this.isOverlayKeyUsed = false;
  }

  private syncWindowVisibility() {
    if (!this.window) return;
    if (this.poeWindow.isWayland) {
      if (this.isInteractable) this.showOverlay();
      else if (this.window.isVisible()) this.window.hide();
      return;
    }
    if (!this.hideOverlayOnBlur) return;
    if (this.isInteractable || (this.shouldShowOverlay && this.poeWindow.isActive)) {
      this.showOverlay();
    } else if (this.window.isVisible()) {
      this.window.hide();
    }
  }

  private showOverlay() {
    if (!this.window || this.window.isVisible()) return;
    if (!this.hideOverlayOnBlur && !this.poeWindow.isWayland) return;
    if (this.poeWindow.isWayland) this.window.show();
    else this.window.showInactive();
    if (!this.poeWindow.isWayland) this.window.setAlwaysOnTop(true, "screen-saver");
  }
}
