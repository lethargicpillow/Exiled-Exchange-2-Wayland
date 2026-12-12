import path from "path";
import crypto from "crypto";
import fs from "fs";
import { app } from "electron";
import type { Server } from "http";
import { httpAuthorized } from "../LocalAccess";
const imageTypes: Record<string, string> = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".bmp": "image/bmp", ".avif": "image/avif", ".ico": "image/x-icon" };

export function addFileUploadRoutes(server: Server) {
  const uploadsPath = () => path.join(app.getPath("userData"), "apt-data", "files");

  server.addListener("request", (req, res) => {
    if (req.method !== "GET" || !req.url?.startsWith("/uploads/")) return;

    if (!httpAuthorized(req, res)) return;
    const filename = req.url.slice("/uploads/".length);
    const type = imageTypes[path.extname(filename).toLowerCase()];
    if (!/^[a-f0-9]{32}\.[a-zA-Z0-9]{1,8}$/.test(filename) || !type) { res.writeHead(400).end(); return; }
    const stream = fs.createReadStream(path.join(uploadsPath(), filename));
    stream.on("error", () => { if (!res.headersSent) res.writeHead(404).end(); else res.destroy(); });
    res.setHeader("content-type", type);
    res.setHeader("X-Content-Type-Options", "nosniff");
    stream.pipe(res);
  });

  server.addListener("request", (req, res) => {
    if (req.method !== "POST" || !req.url?.startsWith("/uploads/")) return;

    if (!httpAuthorized(req, res)) return;
    const extension = path.extname(req.url).toLowerCase();
    if (!imageTypes[extension]) { res.writeHead(415).end(); return; }
    let contents = Buffer.alloc(0);
    req.on("data", (chunk) => {
      if (contents.length + chunk.length > 16_000_000) {
        return req.destroy();
      }
      contents = Buffer.concat([contents, chunk]);
    });
    req.once("end", () => {
      const hash = crypto.createHash("md5").update(contents).digest("hex");
      const filename = `${hash}${extension}`;

      fs.mkdirSync(uploadsPath(), { recursive: true });
      fs.writeFileSync(path.join(uploadsPath(), filename), contents, { flag: "w" });

      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ name: filename }));
    });
  });
}
