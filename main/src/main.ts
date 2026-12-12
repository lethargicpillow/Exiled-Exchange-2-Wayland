"use strict";

import { app, dialog, systemPreferences } from "electron";
import { uIOhook } from "uiohook-napi";
import os from "node:os";
import path from "node:path";
import fs from "node:fs";
import { startServer, eventPipe, server } from "./server";
import { Logger } from "./RemoteLogger";
import { GameWindow } from "./windowing/GameWindow";
import { OverlayWindow } from "./windowing/OverlayWindow";
import { GameConfig } from "./host-files/GameConfig";
import { Shortcuts } from "./shortcuts/Shortcuts";
import { AppUpdater } from "./AppUpdater";
import { AppTray } from "./AppTray";
import { OverlayVisibility } from "./windowing/OverlayVisibility";
import { GameLogWatcher } from "./host-files/GameLogWatcher";
import { HttpProxy } from "./proxy";
import { installExtension, VUEJS_DEVTOOLS } from "electron-devtools-installer";
import { FileWriter } from "./host-files/FileWriter";
import { isKdeWayland } from "./windowing/WaylandTracker";
import { YdotooldManager } from "./linux/YdotooldManager";
import { debug } from "./debug";
import { stopWaylandInput } from "./shortcuts/InputSynth";

if (isKdeWayland()) {
  const previewData = path.join(app.getPath("appData"), "exiled-exchange-2-wayland-preview");
  fs.mkdirSync(previewData, { recursive: true });
  app.setPath("userData", previewData);
}

if (!app.requestSingleInstanceLock()) {
  app.exit();
}

if (process.platform !== "darwin") {
  app.disableHardwareAcceleration();
}
app.enableSandbox();
let tray: AppTray;
let ydotooldManager: YdotooldManager | null = null;

(async () => {
  if (process.platform === "darwin") {
    async function ensureAccessibilityPermission(): Promise<boolean> {
      if (systemPreferences.isTrustedAccessibilityClient(false)) return true;

      // Trigger the system prompt
      systemPreferences.isTrustedAccessibilityClient(true);

      const maxWaitTime = 15000; // 15 seconds
      const startTime = Date.now();

      return await new Promise((resolve) => {
        const interval = setInterval(() => {
          if (systemPreferences.isTrustedAccessibilityClient(false)) {
            clearInterval(interval);
            resolve(true);
          }

          // Stop waiting if time runs out
          if (Date.now() - startTime > maxWaitTime) {
            clearInterval(interval);
            resolve(false);
          }
        }, 1000);
      });
    }
    const hasPermission = await ensureAccessibilityPermission();
    if (!hasPermission) {
      console.warn("Accessibility permission not granted, exiting");
      app.quit();
      return;
    }
    console.log("Accessibility permission granted, starting app");
  }

  app.on("ready", async () => {
    tray = new AppTray(eventPipe);
    const logger = new Logger(eventPipe);

    // Start the bundled ydotoold daemon on KDE Wayland.
    // All binaries (ydotool, ydotoold, wl-copy, wl-paste) are bundled
    // in the AppImage. The only thing the user may need is /dev/uinput
    // write permission (input group membership).
    if (isKdeWayland()) {
      ydotooldManager = new YdotooldManager(logger);
      const status = await ydotooldManager.start();

      if (status !== "started") {
        const result = dialog.showMessageBoxSync({
          type: "warning",
          title: "Input Permission Required",
          message:
            "Exiled Exchange 2 needs access to /dev/uinput for keyboard " +
            "input on Wayland.\n\n" +
            "Check /dev/uinput access and the daemon log. For a temporary test:\n\n" +
            "  sudo modprobe uinput\n" +
            "  sudo setfacl -m u:$USER:rw /dev/uinput\n\n" +
            "Item copying is unavailable without a working daemon.",
          buttons: ["Continue Anyway", "Exit"],
        });
        if (result === 1) {
          app.quit();
          return;
        }
      }

      // Clean up ydotoold on exit
      app.on("will-quit", () => {
        debug("[Shutdown] stopping private input daemon");
        ydotooldManager?.stop();
        debug("[Shutdown] input daemon stop requested");
      });
    }

    const gameConfig = new GameConfig(eventPipe, logger);
    const poeWindow = new GameWindow(logger);

    // On quit (auto-quit when PoE2 closes, or via the tray), unload the
    // KWin tracker script + clear its global shortcut registrations first,
    // so a dead script doesn't keep swallowing Ctrl+D / Shift+Space. Async
    // cleanup needs preventDefault; cap it so we never hang on exit.
    if (poeWindow.isWayland) {
      let quitState: "running" | "cleaning" | "done" = "running";
      app.on("before-quit", (event) => {
        if (quitState === "done") return;
        event.preventDefault();
        if (quitState === "cleaning") return;
        quitState = "cleaning";
        const startedAt = performance.now();
        debug("[Shutdown] begin");
        tray.destroy();
        let timer: ReturnType<typeof setTimeout>;
        const deadline = new Promise<"timeout">((resolve) => {
          timer = setTimeout(() => resolve("timeout"), 1500);
        });
        void Promise.race([
          Promise.all([poeWindow.dispose(), stopWaylandInput()]).then(() => "cleaned" as const),
          deadline,
        ]).then((result) => {
          if (result === "timeout") {
            logger.write("warn [Shutdown] KWin cleanup timed out");
          }
        }).catch((error) => {
          logger.write("warn [Shutdown] KWin cleanup failed: " + String(error));
        }).finally(() => {
          clearTimeout(timer);
          quitState = "done";
          debug("[Shutdown] cleanup finished", { elapsedMs: Math.round(performance.now() - startedAt) });
          app.quit();
        });
      });
      app.on("will-quit", () => debug("[Shutdown] will-quit"));
      app.on("quit", () => debug("[Shutdown] quit"));
    }
    const appUpdater = new AppUpdater(eventPipe);
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const _httpProxy = new HttpProxy(server, logger);
    const fileWriter = new FileWriter(eventPipe, logger);
    const gameLogWatcher = new GameLogWatcher(eventPipe, logger, fileWriter);

    if (process.env.VITE_DEV_SERVER_URL) {
      try {
        await installExtension(VUEJS_DEVTOOLS);
        logger.write("info Vue Devtools installed");
      } catch (error) {
        logger.write(`error installing Vue Devtools: ${error}`);
        console.log(`error installing Vue Devtools: ${error}`);
      }
    }
    process.addListener("uncaughtException", (err) => {
      logger.write(`error [uncaughtException] ${err.message}, ${err.stack}`);
    });
    process.addListener("unhandledRejection", (reason) => {
      logger.write(`error [unhandledRejection] ${(reason as Error).stack}`);
    });

    setTimeout(
      async () => {
        const overlay = new OverlayWindow(eventPipe, logger, poeWindow);
        // eslint-disable-next-line no-new
        new OverlayVisibility(eventPipe, overlay, gameConfig);
        const shortcuts = await Shortcuts.create(
          logger,
          overlay,
          poeWindow,
          gameConfig,
          eventPipe,
        );
        eventPipe.onEventAnyClient(
          "CLIENT->MAIN::update-host-config",
          (cfg) => {
            overlay.updateOpts(cfg.overlayKey, cfg.windowTitle, cfg.hideOverlayOnBlur);
            shortcuts.updateActions(
              cfg.shortcuts,
              cfg.stashScroll,
              cfg.logKeys,
              cfg.restoreClipboard,
              cfg.language,
            );
            shortcuts.updateDelay(cfg.initialDelay);
            gameLogWatcher.restart(cfg.clientLog ?? "", cfg.readClientLog);
            gameConfig.readConfig(cfg.gameConfig ?? "");
            appUpdater.checkAtStartup();
            tray.overlayKey = cfg.overlayKey;
            fileWriter.restart(cfg.libraryAlpha, cfg.libraryOutputPath);
          },
        );
        if (!isKdeWayland()) {
          uIOhook.start();
          console.log("uIOhook started");
        }
        const port = await startServer(appUpdater, logger);
        // TODO: move up (currently crashes)
        logger.write(`info ${os.type()} ${os.release} / v${app.getVersion()}`);
        overlay.loadAppPage(port);
        tray.serverPort = port;
      },
      // fixes(linux): window is black instead of transparent
      process.platform === "linux" ? 1000 : 0,
    );
  });
})();
