import { execFile, spawnSync } from "child_process";
import { randomUUID } from "node:crypto";
import { captureWaylandItem } from "./WaylandClipboardTransaction";
import { clipboard } from "electron";
import type { Logger } from "../RemoteLogger";
import { isKdeWayland } from "../windowing/WaylandTracker";
import { getBinPath, getBundledEnv } from "../linux/BundledBins";
import { debug } from "../debug";

const POLL_DELAY = 48;
const WAYLAND_POLL_DELAY = 12;
const POLL_LIMIT = 1500;
const FORCE_EMPTY_PREFIX = "__EE2_FORCE_EMPTY_";

// Under native KDE Wayland the overlay process is XWayland; PoE2 is native
// Wayland. Electron's clipboard.readText() reads the X11 CLIPBOARD, but
// XWayland only lazily mirrors the Wayland selection into it (usually on a
// focus change), so polling sees nothing during the action. Shell out to
// wl-paste to read the Wayland selection directly.
const USE_WL_PASTE = isKdeWayland();

function readWaylandClipboardText(): string {
  {
    const result = spawnSync(getBinPath("wl-paste"), ["--no-newline"], {
      encoding: "utf-8",
      timeout: 100,
      env: getBundledEnv(),
    });
    if (result.status === 0 && typeof result.stdout === "string") {
      return result.stdout;
    }
    const err = result.stderr?.trim() || result.error?.message || String(result.status);
    if (/no selection/i.test(err)) return "";
    throw new Error("wl-paste failed: " + err);
  }
}

// Do not block Electron's main event loop while waiting for a Wayland
// clipboard owner to serve its data. Each poll completes before the next.
function readWaylandClipboardTextAsync(): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(getBinPath("wl-paste"), ["--no-newline"], {
      encoding: "utf-8",
      timeout: 100,
      env: getBundledEnv(),
    }, (error, stdout, stderr) => {
      if (!error) {
        resolve(stdout);
      } else if (/no selection/i.test(stderr)) {
        resolve("");
      } else {
        reject(new Error("wl-paste failed: " + (stderr.trim() || error.message)));
      }
    });
  });
}

function writeWaylandClipboardText(text: string): void {
  {
    const result = spawnSync(getBinPath("wl-copy"), ["--type", "text/plain"], {
      input: text,
      encoding: "utf-8",
      timeout: 500,
      env: getBundledEnv(),
    });
    if (result.status !== 0) throw new Error("wl-copy failed: " + (result.stderr?.trim() || result.error?.message || String(result.status)));
    return;
  }
}

async function readClipboardText(): Promise<string> {
  return USE_WL_PASTE ? readWaylandClipboardText() : await clipboard.readText();
}

async function writeClipboardText(text: string): Promise<void> {
  if (USE_WL_PASTE) writeWaylandClipboardText(text);
  else await clipboard.writeText(text);
}

// PoE must read clipboard within this timeframe,
// after that we restore clipboard.
// If game lagged for some reason, it will read
// wrong content (= restored clipboard, potentially containing password).
const RESTORE_AFTER = 120;

export class HostClipboard {
  private pollPromise?: Promise<string>;
  private elapsed = 0;
  private shouldRestore = false;
  private initialDelay = USE_WL_PASTE ? WAYLAND_POLL_DELAY : POLL_DELAY;

  private isRestored = true;

  get isPolling() {
    return this.pollPromise != null;
  }

  constructor(private logger: Logger) {}

  updateOptions(restoreClipboard: boolean) {
    this.shouldRestore = restoreClipboard;
  }

  async readItemText(onReady?: () => void | Promise<void>, stillValid?: () => boolean): Promise<string> {
    this.elapsed = 0;
    if (this.pollPromise) {
      return await this.pollPromise;
    }

    if (USE_WL_PASTE) {
      if (!onReady || !stillValid) throw new Error("Wayland clipboard capture requires a valid game context");
      const operation = captureWaylandItem({
        readInitial: readWaylandClipboardText, read: readWaylandClipboardTextAsync,
        write: writeWaylandClipboardText, synthesize: onReady, stillValid,
        isItem: text => Boolean(isPoeItem(text)),
        sleep: ms => new Promise(resolve => setTimeout(resolve, ms)),
        now: () => performance.now(), marker: FORCE_EMPTY_PREFIX + randomUUID(),
        initialDelay: this.initialDelay, pollDelay: WAYLAND_POLL_DELAY,
        limit: POLL_LIMIT, restore: this.shouldRestore,
        log: message => debug("[ClipboardPoller]", message),
      });
      this.pollPromise = operation;
      try { return await operation; }
      finally { if (this.pollPromise === operation) this.pollPromise = undefined; }
    }

    const operation = this.captureNativeItem(onReady);
    this.pollPromise = operation;
    try { return await operation; }
    finally { if (this.pollPromise === operation) this.pollPromise = undefined; }
  }

  private async captureNativeItem(onReady?: () => void | Promise<void>): Promise<string> {
    const preparationStart = performance.now();
    let textBefore = await readClipboardText();
    if (isPoeItem(textBefore)) {
      textBefore = "";
      if (process.platform !== "linux") {
        await writeClipboardText("");
      } else {
        // workaround KDE's "Prevent empty clipboard" feature (routed through
        // writeClipboardText so it uses wl-copy on native Wayland)
        // see https://github.com/SnosMe/awakened-poe-trade/issues/1790#issuecomment-4062830614
        await writeClipboardText(`__EE2_FORCE_EMPTY_${Date.now()}`);
      }
    } else if (process.platform === "linux") {
      // workaround bug in Proton 10+ https://github.com/SnosMe/awakened-poe-trade/issues/1846
      await writeClipboardText(`__EE2_FORCE_EMPTY_${Date.now()}`);
    }

    // Prepare the clipboard before emitting any synthetic keys.
    const preparedAt = performance.now();
    await onReady?.();
    let pollCount = 0;
    debug("[ClipboardPoller] prepared; waiting for item", { preparationMs: Math.round(preparedAt - preparationStart), initialDelayMs: this.initialDelay });
    const deadline = Date.now() + POLL_LIMIT;
    return new Promise<string>((resolve, reject) => {
      const poll = async () => {
        pollCount++;
        let textAfter: string;
        try {
          textAfter = await readClipboardText();
        } catch (error) {
          reject(error);
          return;
        }

        if (isPoeItem(textAfter)) {
          if (this.shouldRestore) {
            try { await writeClipboardText(textBefore); }
            catch (error) { this.logger.write("warn [ClipboardPoller] restore failed: " + String(error)); }
          }
          debug("[ClipboardPoller] item ready", { elapsedMs: Math.round(performance.now() - preparedAt), polls: pollCount });
          resolve(textAfter);
        } else {
          this.elapsed += POLL_DELAY;
          if (USE_WL_PASTE ? Date.now() < deadline : this.elapsed < POLL_LIMIT) {
            setTimeout(() => void poll(), USE_WL_PASTE ? WAYLAND_POLL_DELAY : POLL_DELAY);
          } else {
            if (this.shouldRestore && (!USE_WL_PASTE || textAfter.startsWith(FORCE_EMPTY_PREFIX))) {
              try { await writeClipboardText(textBefore); }
              catch (error) { this.logger.write("warn [ClipboardPoller] restore failed: " + String(error)); }
            }
  
            if (!isPoeItem(textAfter)) {
              this.logger.write("warn [ClipboardPoller] No item text found.");
            }
            reject(new Error("Reading clipboard timed out"));
          }
        }
      };
      setTimeout(() => void poll(), this.initialDelay);
    });

  }

  // when `shouldRestore` is false, this function continues
  // to work as a throttler for callback
  async restoreShortly(cb: () => void | Promise<void>): Promise<void> {
    // Not only do we not overwrite the clipboard, but we don't exec callback.
    // This throttling helps against disconnects from "Too many actions".
    if (!this.isRestored) {
      return;
    }

    this.isRestored = false;
    try {
      const saved = await readClipboardText();
      await cb();
      setTimeout(() => {
        void (async () => {
          try { if (this.shouldRestore) await writeClipboardText(saved); }
          catch (error) { this.logger.write("warn [Clipboard] restore failed: " + String(error)); }
          finally { this.isRestored = true; }
        })();
      }, RESTORE_AFTER);
    } catch (error) {
      this.isRestored = true;
      this.logger.write("warn [Clipboard] action failed: " + String(error));
    }
  }

  // Expose write for use by text-box and other callers
  writeText(text: string): Promise<void> {
    return writeClipboardText(text);
  }

  // Expose read for use by callers that need raw clipboard access
  readText(): Promise<string> {
    return readClipboardText();
  }

  updateDelay(delay: number) {
    // The upstream default 48 ms is unnecessarily slow for native Wayland.
    // Preserve user-selected non-default values.
    this.initialDelay = USE_WL_PASTE && delay === POLL_DELAY ? WAYLAND_POLL_DELAY : delay;
  }
}

function isPoeItem(text: string) {
  return LANGUAGE_DETECTOR.find(
    ({ firstLine, uncutSkillGemLine }) =>
      text.startsWith(firstLine) || text.startsWith(uncutSkillGemLine),
  );
}

const LANGUAGE_DETECTOR = [
  {
    lang: "en",
    firstLine: "Item Class: ",
    uncutSkillGemLine: "Rarity: ",
  },
  {
    lang: "ru",
    firstLine: "Класс предмета: ",
    uncutSkillGemLine: "Редкость: ",
  },
  {
    lang: "fr",
    firstLine: "Classe d'objet: ",
    uncutSkillGemLine: "Rareté: ",
  },
  {
    lang: "de",
    firstLine: "Gegenstandsklasse: ",
    uncutSkillGemLine: "Seltenheit: ",
  },
  {
    lang: "pt",
    firstLine: "Classe do Item: ",
    uncutSkillGemLine: "Raridade: ",
  },
  {
    lang: "es",
    firstLine: "Clase de objeto: ",
    uncutSkillGemLine: "Rareza: ",
  },
  {
    lang: "th",
    firstLine: "ชนิดไอเทม: ",
    uncutSkillGemLine: "Rarity: ",
  },
  {
    lang: "ko",
    firstLine: "아이템 종류: ",
    uncutSkillGemLine: "아이템 희귀도: ",
  },
  {
    lang: "cmn-Hant",
    firstLine: "物品種類: ",
    uncutSkillGemLine: "稀有度: ",
  },
  {
    lang: "cmn-Hans",
    firstLine: "物品类别: ",
    uncutSkillGemLine: "Rarity: ",
  },
  {
    lang: "ja",
    firstLine: "アイテムクラス: ",
    uncutSkillGemLine: "レアリティ: ",
  },
];
