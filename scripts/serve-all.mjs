// Zero-dependency local static server for all 3 Open Agentic Web sites.
// Glassbox:  http://127.0.0.1:8781
// HarborHub: http://127.0.0.1:8782
// VulnLab:   http://127.0.0.1:8783

import http from "node:http";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const SITES = [
  { name: "glassbox", port: 8781, dir: path.join(ROOT, "sites", "glassbox") },
  { name: "harbor-hub", port: 8782, dir: path.join(ROOT, "sites", "harbor-hub") },
  { name: "vuln-lab", port: 8783, dir: path.join(ROOT, "sites", "vuln-lab") },
];

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".hocon": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".txt": "text/plain; charset=utf-8",
  ".ico": "image/x-icon",
};

function needsCors(urlPath) {
  return (
    urlPath === "/agent-manifest.json" ||
    urlPath === "/links.json" ||
    urlPath === "/agent-mcp.json" ||
    urlPath.endsWith(".network.json") ||
    urlPath.endsWith(".hocon") ||
    urlPath.startsWith("/.well-known/") ||
    urlPath.startsWith("/bridge/")
  );
}

function setCorsHeaders(res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
}

function createSiteServer(site) {
  return http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url || "/", `http://127.0.0.1:${site.port}`);
    let urlPath = decodeURIComponent(reqUrl.pathname);

    if (req.method === "OPTIONS") {
      setCorsHeaders(res);
      res.writeHead(204);
      res.end();
      return;
    }

    if (needsCors(urlPath)) {
      setCorsHeaders(res);
    }

    if (urlPath.endsWith("/")) {
      urlPath += "index.html";
    }

    const safeRel = path.normalize(urlPath).replace(/^(\.\.[/\\])+/, "").replace(/^[/\\]+/, "");
    let filePath = path.resolve(site.dir, safeRel);
    if (!filePath.startsWith(site.dir)) {
      res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Forbidden");
      return;
    }

    try {
      let fileStat = await stat(filePath);
      if (fileStat.isDirectory()) {
        filePath = path.join(filePath, "index.html");
        fileStat = await stat(filePath);
      }
      const data = await readFile(filePath);
      const ext = path.extname(filePath).toLowerCase();
      res.setHeader("Content-Type", MIME[ext] || "application/octet-stream");
      res.setHeader("Content-Length", data.length);
      res.setHeader("Cache-Control", "no-store");
      res.writeHead(200);
      if (req.method === "HEAD") {
        res.end();
      } else {
        res.end(data);
      }
    } catch (error) {
      if (error && (error.code === "ENOENT" || error.code === "ENOTDIR")) {
        res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("Not found");
      } else {
        res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("Internal server error");
      }
    }
  });
}

const servers = SITES.map((site) => {
  const server = createSiteServer(site);
  server.listen(site.port, "127.0.0.1", () => {
    console.log(`[serve-all] ${site.name} listening on http://127.0.0.1:${site.port}/`);
  });
  return server;
});

function shutdown() {
  for (const server of servers) {
    server.close();
  }
  process.exit(0);
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
