import type { IpcEvent } from "../../ipc/types";
import type { ClientRole } from "./LocalAccess";

type Obj = Record<string, unknown>;
const obj = (v: unknown): v is Obj => v !== null && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown): v is string => typeof v === "string";
const bool = (v: unknown): v is boolean => typeof v === "boolean";
const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const nullableStr = (v: unknown) => v == null || str(v);
const point = (v: unknown) => obj(v) && num(v.x) && num(v.y);
function shortcut(v: unknown): boolean {
  if (!obj(v) || !str(v.shortcut) || v.shortcut.length > 128 || (v.keepModKeys !== undefined && v.keepModKeys !== true) || !obj(v.action)) return false;
  const a = v.action;
  switch (a.type) {
    case "copy-item": return str(a.target) && (a.focusOverlay === undefined || bool(a.focusOverlay));
    case "ocr-text": return a.target === "heist-gems";
    case "trigger-event": return str(a.target);
    case "stash-search": return str(a.text);
    case "paste-in-chat": return str(a.text) && bool(a.send);
    case "toggle-overlay": case "test-only": return true;
    default: return false;
  }
}
function hostConfig(p: Obj): boolean {
  return Array.isArray(p.shortcuts) && p.shortcuts.length <= 256 && p.shortcuts.every(shortcut) &&
    ["restoreClipboard","stashScroll","logKeys","readClientLog","libraryAlpha","hideOverlayOnBlur"].every(k => bool(p[k])) &&
    ["overlayKey","windowTitle","language"].every(k => str(p[k])) &&
    ["clientLog","gameConfig","libraryOutputPath"].every(k => nullableStr(p[k])) &&
    num(p.initialDelay) && p.initialDelay >= 0 && p.initialDelay <= 400;
}
export function decodeClientEvent(text: string, role: ClientRole): IpcEvent | undefined {
  let e: unknown;
  try { e = JSON.parse(text); } catch { return; }
  if (!obj(e) || !str(e.name)) return;
  const p = e.payload;
  let valid = false;
  switch (e.name) {
    case "OVERLAY->MAIN::focus-game":
      valid = role === "overlay" && p === undefined; break;
    case "OVERLAY->MAIN::render-state":
      valid = role === "overlay" && obj(p) && bool(p.shouldShow); break;
    case "OVERLAY->MAIN::track-area":
      valid = role === "overlay" && obj(p) && str(p.holdKey) && num(p.closeThreshold) &&
        point(p.from) && obj(p.area) && point(p.area) && num(p.area.width) && num(p.area.height) && num(p.dpr); break;
    case "CLIENT->MAIN::used-recently":
      valid = obj(p) && bool(p.isOverlay); if (valid) e.payload = { isOverlay: role === "overlay" }; break;
    case "CLIENT->MAIN::update-host-config": valid = obj(p) && hostConfig(p); break;
    case "CLIENT->MAIN::save-config":
      if (obj(p) && str(p.contents) && bool(p.isTemporary)) {
        try { valid = obj(JSON.parse(p.contents)); } catch {}
      } break;
    case "CLIENT->MAIN::user-action":
      valid = obj(p) && (["check-for-update","update-and-restart","quit"].includes(String(p.action)) || (p.action === "stash-search" && str(p.text))); break;
    case "CLIENT->MAIN::re-parse-log": valid = p === undefined; break;
    case "CLIENT->MAIN::write-data":
      valid = obj(p) && ((p.action === "log-item" && str(p.text)) ||
        (p.action === "session" && bool(p.start) && (!p.start || (str(p.name) && str(p.header)))) ||
        (p.action === "client-log-event" && obj(p.data) && num(p.data.ts) && num(p.data.ms) && str(p.data.type) && bool(p.close))); break;
  }
  return valid ? e as unknown as IpcEvent : undefined;
}
