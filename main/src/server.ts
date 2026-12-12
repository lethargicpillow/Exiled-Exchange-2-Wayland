import { WebSocketServer, WebSocket } from "ws";
import { configureLocalAccess, httpAuthorized, localOriginAllowed, roleForToken, type ClientRole } from "./LocalAccess";
import { decodeClientEvent } from "./IpcValidation";
import { type AddressInfo } from "net";
import { createServer } from "http";
import { EventEmitter } from "events";
import * as fs from "fs";
import * as path from "path";
import { app } from "electron";
import { IpcEvent, IpcEventPayload, HostState } from "../../ipc/types";
import { ConfigStore } from "./host-files/ConfigStore";
import { addFileUploadRoutes } from "./host-files/file-uploads";
import type { AppUpdater } from "./AppUpdater";
import type { Logger } from "./RemoteLogger";

export const server = createServer();
const websocketServer = new WebSocketServer({ noServer: true, maxPayload: 2 * 1024 * 1024 });
let lastActiveClient: WebSocket | undefined;
let overlayClient: WebSocket | undefined;
const clientRoles = new WeakMap<WebSocket, ClientRole>();

addFileUploadRoutes(server);

if (!process.env.VITE_DEV_SERVER_URL) {
  server.addListener("request", (req, res) => {
    if (
      req.url?.startsWith("/config") ||
      req.url?.startsWith("/uploads") ||
      req.url?.startsWith("/proxy")
    )
      return;

    if (req.method !== "GET" && req.method !== "HEAD") { res.writeHead(405).end(); return; }
    let filePath: string;
    try {
      filePath = decodeURIComponent(new URL(req.url!, "http://localhost").pathname);
    } catch { res.writeHead(400).end(); return; }
    if (filePath === "/") filePath = "/index.html";
    const resolved = path.resolve(__dirname, "." + filePath);
    if (!resolved.startsWith(path.resolve(__dirname) + path.sep) || filePath.includes("\\") || filePath.includes("\0")) { res.writeHead(403).end(); return; }
    if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) { res.writeHead(404).end(); return; }
    switch (path.extname(filePath)) {
      case ".html":
        res.setHeader("content-type", "text/html");
        break;
      case ".js":
        res.setHeader("content-type", "text/javascript");
        break;
      case ".css":
        res.setHeader("content-type", "text/css");
        break;
      case ".json":
        res.setHeader("content-type", "application/json");
        break;
      case ".svg":
        res.setHeader("content-type", "image/svg+xml");
        break;
    }

    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    if (req.method === "HEAD") { res.end(); return; }
    fs.createReadStream(resolved).on("error", () => res.destroy()).pipe(res);
  });
}

const evBus = new EventEmitter();

export function onEventAnyClient<Name extends IpcEvent["name"]>(
  name: Name,
  cb: (payload: IpcEventPayload<Name>) => void,
) {
  evBus.on(name, cb);
}

export function sendEventTo(
  target: "last-active" | "any" | "broadcast" | "overlay",
  event: IpcEvent,
) {
  const msg = JSON.stringify(event);
  if (target === "broadcast") {
    for (const client of websocketServer.clients) {
      if (client.readyState === WebSocket.OPEN) client.send(msg);
    }
  } else {
    const client = target === "overlay" ? overlayClient : lastActiveClient;
    if (client?.readyState === WebSocket.OPEN) client.send(msg);
  }
}

export interface ServerEvents {
  onEventAnyClient: typeof onEventAnyClient;
  sendEventTo: typeof sendEventTo;
}
export const eventPipe = {
  onEventAnyClient,
  sendEventTo,
};

server.on("upgrade", (req, socket, head) => {
  let url: URL;
  try { url = new URL(req.url!, "http://localhost"); } catch { return socket.destroy(); }
  const role = roleForToken(url.searchParams.get("session"));
  if (url.pathname !== "/events" || !role || !localOriginAllowed(req.headers.host, req.headers.origin, true)) {
    socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
    return;
  }
  websocketServer.handleUpgrade(req, socket, head, (ws) => {
    clientRoles.set(ws, role);
    websocketServer.emit("connection", ws, req);
  });
});

export async function startServer(
  appUpdater: AppUpdater,
  logger: Logger,
): Promise<number> {
  const configStore = new ConfigStore(eventPipe);

  websocketServer.on("connection", (socket) => {
    const role = clientRoles.get(socket);
    if (!role) { socket.close(1008); return; }
    lastActiveClient = socket;
    if (role === "overlay") {
      const previous = overlayClient;
      overlayClient = socket;
      previous?.close(1000);
    }
    socket.on("message", (bytes, isBinary) => {
      const event = !isBinary && decodeClientEvent(bytes.toString("utf-8"), role);
      if (!event) {
        logger.write(`warn [IPC] rejected invalid ${role} message`);
        socket.close(1008, "Invalid IPC event"); return;
      }
      if (event.name === "CLIENT->MAIN::used-recently") lastActiveClient = socket;
      evBus.emit(event.name, event.payload);
    });
    socket.on("close", () => {
      if (overlayClient === socket) overlayClient = undefined;
      if (lastActiveClient === socket) {
        lastActiveClient = overlayClient ?? [...websocketServer.clients].find(c => c.readyState === WebSocket.OPEN);
        if (lastActiveClient) evBus.emit("CLIENT->MAIN::used-recently", { isOverlay: clientRoles.get(lastActiveClient) === "overlay" });
      }
    });
    sendEventTo("last-active", {
      name: "MAIN->CLIENT::log-entry",
      payload: { message: logger.history },
    });
  });

  server.addListener("request", async (req, res) => {
    if (req.url === "/config") {
      if (!httpAuthorized(req, res)) return;
      res.setHeader("cache-control", "no-store");
      res.setHeader("content-type", "application/json");
      const resBody: HostState = {
        version: app.getVersion(),
        updater: appUpdater.info,
        contents: await configStore.load(),
      };
      res.end(JSON.stringify(resBody));
    }
  });

  let port = process.env.VITE_DEV_SERVER_URL ? 8584 : 0;
  let host = "127.0.0.1";
  // --listen=[host][:port]
  const listenOpt = process.argv.find((arg) => arg.startsWith("--listen"));
  if (listenOpt) {
    const [hostArg, portArg] = listenOpt.split("=")[1].split(":");
    if (hostArg) host = hostArg;
    if (portArg) port = parseInt(portArg, 10);
  }

  if (host !== "127.0.0.1" && host !== "localhost") throw new Error("EE2 IPC is loopback-only");
  return await new Promise((resolve, reject) => {
    server
      .listen({ port, host })
      .once("error", reject)
      .once("listening", () => {
        const actualPort = (server.address() as AddressInfo).port;
        configureLocalAccess(actualPort, process.env.VITE_DEV_SERVER_URL);
        resolve(actualPort);
      });
  });
}
