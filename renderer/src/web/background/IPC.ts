import type {
  IpcEvent,
  IpcEventPayload,
  UpdateInfo,
  HostState,
} from "@ipc/types";
import { shallowRef } from "vue";
import Sockette from "sockette";

export class HostTransport {
  private evBus = new EventTarget();
  private socket!: Sockette;
  private session = "";
  logs = shallowRef("");
  version = shallowRef("0.0.00000");
  updateInfo = shallowRef<UpdateInfo>({ state: "initial" });

  async init() {
    const fragment = new URLSearchParams(location.hash.slice(1));
    const token = fragment.get("ee2-session");
    if (token) {
      sessionStorage.setItem("ee2-session", token);
      history.replaceState(null, "", location.pathname + location.search);
    }
    this.session = sessionStorage.getItem("ee2-session") ?? "";
    if (!/^[a-f0-9]{64}$/.test(this.session)) throw new Error("Open EE2 from its tray to establish a local session");
    this.onEvent("MAIN->CLIENT::log-entry", (entry) => {
      this.logs.value += entry.message;
    });
    this.onEvent("MAIN->CLIENT::updater-state", (info) => {
      this.updateInfo.value = info;
    });
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.socket?.close();
        reject(new Error("Local IPC connection timed out; reopen EE2 from the tray"));
      }, 5000);
      this.socket = new Sockette(`ws://${window.location.host}/events?session=${this.session}`, {
        onmessage: (e) => {
          this.selfDispatch(JSON.parse(e.data));
        },
        onopen: () => { clearTimeout(timer); resolve(); },
      });
    });
  }

  selfDispatch(event: IpcEvent) {
    this.evBus.dispatchEvent(
      new CustomEvent(event.name, {
        detail: event.payload,
      }),
    );
  }

  sendEvent(event: IpcEvent) {
    // Browser settings render the same Vue tree, but are not the overlay.
    if (!this.isElectron && event.name.startsWith("OVERLAY->MAIN::")) return;
    this.socket.send(JSON.stringify(event));
  }

  onEvent<Name extends IpcEvent["name"]>(
    name: Name,
    cb: (payload: IpcEventPayload<Name>) => void,
  ): AbortController {
    const controller = new AbortController();
    if (!this.isElectron && name.startsWith("MAIN->OVERLAY")) {
      return controller;
    }

    this.evBus.addEventListener(
      name,
      (e) => {
        cb((e as CustomEvent<IpcEventPayload<Name>>).detail);
      },
      { signal: controller.signal },
    );
    return controller;
  }

  async getConfig(): Promise<string | null> {
    const response = await this.authFetch("/config");
    if (!response.ok) throw new Error(`Local configuration request failed (HTTP ${response.status}); reopen EE2 from the tray`);
    const config = (await response.json()) as HostState;
    // TODO: refactor this
    this.version.value = config.version;
    this.updateInfo.value = config.updater;
    return config.contents;
  }

  async importFile(file: File): Promise<string> {
    const response = await this.authFetch(`/uploads/${encodeURIComponent(file.name)}`, {
      method: "POST",
      headers: { "Content-Type": "application/octet-stream" },
      body: file,
    });
    if (!response.ok) throw new Error(`Local upload failed (HTTP ${response.status})`);
    const body = (await response.json()) as { name: string };
    return body.name;
  }

  authFetch = (url: string, init?: RequestInit): Promise<Response> => {
    if (!url.startsWith("/") || new URL(url, location.origin).origin !== location.origin) throw new Error("Local URL required");
    const headers = new Headers(init?.headers);
    headers.set("Authorization", `Bearer ${this.session}`);
    return window.fetch(url, { ...init, headers, redirect: "error" });
  };

  proxy: (typeof window)["fetch"] = async (url, init) => {
    return this.authFetch(`/proxy/${url as string}`, init);
  };

  get isElectron() {
    return navigator.userAgent.includes("Electron");
  }
}

export const MainProcess = new HostTransport();
export const Host = MainProcess;
