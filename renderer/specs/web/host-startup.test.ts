import { afterEach, expect, it, vi } from "vitest";
import { startHost } from "@/web/background/startHost";
import type { HostTransport } from "@/web/background/IPC";

const socket = vi.hoisted(() => ({ send: vi.fn(), open: vi.fn() }));
vi.mock("sockette", () => ({
  default: class {
    constructor(url: string, opts: { onopen: () => void }) {
      socket.open(url);
      queueMicrotask(opts.onopen);
    }
    send(text: string) { socket.send(text); }
    close() {}
  },
}));

const token = "a".repeat(64);

async function fixture(electron: boolean, status = 200) {
  // Import Vue/HostTransport in the real Node environment before installing
  // a partial browser stub. Vue runtime-dom otherwise assumes document exists.
  // Bypass the global Host mock, not the production transport.
  const actual = await vi.importActual<{ HostTransport: typeof HostTransport }>("@/web/background/IPC");
  const location = new URL("http://localhost:45678/index.html#ee2-session=" + token);
  const values = new Map<string, string>();
  const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
    const authorized = new Headers(init?.headers).get("Authorization") === "Bearer " + token;
    return new Response(authorized && status === 200
      ? JSON.stringify({ contents: null, version: "test", updater: { state: "initial" } })
      : "Forbidden", { status: authorized ? status : 403 });
  });
  vi.stubGlobal("location", location);
  vi.stubGlobal("window", { location, fetch: fetchMock });
  vi.stubGlobal("navigator", { userAgent: electron ? "Electron" : "Firefox" });
  vi.stubGlobal("sessionStorage", {
    setItem: (key: string, value: string) => values.set(key, value),
    getItem: (key: string) => values.get(key) ?? null,
  });
  vi.stubGlobal("history", { replaceState: () => { location.hash = ""; } });
  return { host: new actual.HostTransport(), fetchMock, location };
}
afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); });

it("starts the real authenticated transport before the first config request", async () => {
  const { host, fetchMock, location } = await fixture(true);
  await startHost(host, async () => {
    expect(socket.open).toHaveBeenCalledWith("ws://localhost:45678/events?session=" + token);
    expect(await host.getConfig()).toBeNull();
    host.sendEvent({name:"CLIENT->MAIN::used-recently",payload:{isOverlay:true}});
  });
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(location.hash).toBe("");
  expect(socket.send).toHaveBeenCalledTimes(1);
});

it("reports HTTP 403 rather than parsing a forbidden response as JSON", async () => {
  const { host } = await fixture(true, 403);
  await expect(startHost(host, async () => { await host.getConfig(); })).rejects.toThrow("HTTP 403");
});

it("browser settings never send overlay-only messages", async () => {
  const { host } = await fixture(false);
  await startHost(host, async () => { await host.getConfig(); });
  host.sendEvent({name:"OVERLAY->MAIN::render-state",payload:{shouldShow:true}});
  host.sendEvent({name:"OVERLAY->MAIN::focus-game",payload:undefined});
  expect(socket.send).not.toHaveBeenCalled();
  host.sendEvent({name:"CLIENT->MAIN::used-recently",payload:{isOverlay:false}});
  expect(socket.send).toHaveBeenCalledTimes(1);
});
