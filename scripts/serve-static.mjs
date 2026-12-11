#!/usr/bin/env node
/**
 * Preview the static export exactly as Cloudflare Pages serves it.
 *
 * `out/` is plain files: this adds the MIME types Next's export needs
 * (`text/javascript`, `application/wasm`), the Cloudflare headers from
 * `public/_headers`, trailing-slash directory resolution and the 404 page.
 * Using it for Playwright means the CSP and service worker are exercised,
 * not just the HTML.
 */
import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { extname, join, normalize, resolve, sep } from "node:path";

const ROOT = resolve(process.cwd(), "out");
const PORT = Number(
  process.argv.find((arg) => arg.startsWith("--port="))?.split("=")[1] ??
    process.env.PORT ??
    4176,
);

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json",
  ".wasm": "application/wasm",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
  ".map": "application/json; charset=utf-8",
};

const SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
  "Content-Security-Policy":
    "default-src 'self'; " +
    "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'; " +
    "style-src 'self' 'unsafe-inline'; " +
    "img-src 'self' data: blob: https:; " +
    "font-src 'self' data:; " +
    "connect-src 'self' https: http://localhost:* http://127.0.0.1:*; " +
    "worker-src 'self' blob:; object-src 'none'; base-uri 'self'; " +
    "form-action 'self'; frame-ancestors 'none'",
};

async function resolveFile(pathname) {
  // Decode once, reject traversal, and keep every read under `out/`.
  let clean;
  try {
    clean = decodeURIComponent(pathname.split("?")[0]);
  } catch {
    return null;
  }
  if (clean.includes("\0")) return null;
  const relative = normalize(clean).replace(/^([/\\])+/, "");
  const candidate = resolve(join(ROOT, relative));
  // The site root is `out/` itself; only reject paths that escape it.
  if (candidate !== ROOT && !candidate.startsWith(ROOT + sep)) return null;

  try {
    const info = await stat(candidate);
    if (info.isDirectory()) {
      const index = join(candidate, "index.html");
      await stat(index);
      return index;
    }
    return candidate;
  } catch {
    return null;
  }
}

const server = createServer(async (request, response) => {
  const url = new URL(request.url ?? "/", `http://${request.headers.host ?? "localhost"}`);
  const file = await resolveFile(url.pathname);
  const notFound = !file;
  const served = notFound ? join(ROOT, "404.html") : file;

  let body;
  try {
    body = await readFile(served);
  } catch {
    response.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
    response.end("Static export not found. Run `npm run build` first.");
    return;
  }

  const extension = extname(served).toLowerCase();
  const headers = {
    "Content-Type": TYPES[extension] ?? "application/octet-stream",
    ...SECURITY_HEADERS,
  };

  if (extension === ".html") headers["Cache-Control"] = "no-store";
  else if (url.pathname.startsWith("/_next/static/") || extension === ".wasm") {
    headers["Cache-Control"] = "public, max-age=31536000, immutable";
  } else if (url.pathname === "/sw.js") {
    headers["Cache-Control"] = "no-cache, no-store, must-revalidate";
  }

  response.writeHead(notFound ? 404 : 200, headers);
  response.end(body);
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`Static preview: http://127.0.0.1:${PORT}/ (serving ${ROOT})`);
});
