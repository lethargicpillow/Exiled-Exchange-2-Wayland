import { randomBytes } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
export type ClientRole = "overlay" | "browser";

const tokens: Record<ClientRole, string> = {
  overlay: randomBytes(32).toString("hex"),
  browser: randomBytes(32).toString("hex"),
};
let allowedHosts = new Set<string>();

export function configureLocalAccess(port: number, devUrl?: string | null) {
  allowedHosts = new Set([`localhost:${port}`, `127.0.0.1:${port}`]);
  if (devUrl) allowedHosts.add(new URL(devUrl).host);
}

export function clientUrl(port: number, role: ClientRole): string {
  const url = new URL(process.env.VITE_DEV_SERVER_URL || `http://localhost:${port}/index.html`);
  url.hash = "ee2-session=" + tokens[role];
  return url.href;
}

export function roleForToken(token: unknown): ClientRole | undefined {
  if (typeof token !== "string" || !/^[a-f0-9]{64}$/.test(token)) return;
  if (token === tokens.overlay) return "overlay";
  if (token === tokens.browser) return "browser";
}

export function localOriginAllowed(host: string | undefined, origin: string | undefined, requireOrigin: boolean): boolean {
  if (!host || !allowedHosts.has(host)) return false;
  return origin === undefined ? !requireOrigin : origin === "http://" + host;
}

export function httpAuthorized(req: IncomingMessage, res: ServerResponse): boolean {
  const header = req.headers.authorization;
  const token = typeof header === "string" && header.startsWith("Bearer ") ? header.slice(7) : undefined;
  if (localOriginAllowed(req.headers.host, req.headers.origin, false) && roleForToken(token)) return true;
  res.writeHead(403, { "content-type": "text/plain", "cache-control": "no-store" });
  res.end("Forbidden");
  return false;
}
