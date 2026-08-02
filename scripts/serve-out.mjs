/**
 * Serves the static export with the cross-origin isolation headers that
 * ffmpeg.wasm needs. Used by the Playwright tests and handy for checking a
 * production build locally — `next start` doesn't serve `output: export`.
 */
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..", "out");
const port = Number(process.env.PORT ?? 4321);

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".wasm": "application/wasm",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".map": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
};

async function resolveFile(urlPath) {
  const decoded = decodeURIComponent(urlPath.split("?")[0]);
  const unsafe = path.join(rootDir, decoded);
  const resolved = path.resolve(unsafe);
  // Never serve outside the export directory.
  if (!resolved.startsWith(rootDir)) return null;

  const candidates = [resolved, `${resolved}.html`, path.join(resolved, "index.html")];
  for (const candidate of candidates) {
    try {
      const info = await stat(candidate);
      if (info.isFile()) return candidate;
    } catch {
      // Try the next candidate.
    }
  }
  return null;
}

const server = createServer(async (request, response) => {
  response.setHeader("Cross-Origin-Opener-Policy", "same-origin");
  response.setHeader("Cross-Origin-Embedder-Policy", "require-corp");
  response.setHeader("Cross-Origin-Resource-Policy", "same-origin");

  const file = await resolveFile(request.url ?? "/");
  if (!file) {
    response.statusCode = 404;
    response.end("Not found");
    return;
  }

  response.setHeader(
    "Content-Type",
    MIME_TYPES[path.extname(file).toLowerCase()] ?? "application/octet-stream",
  );
  createReadStream(file).pipe(response);
});

server.listen(port, () => {
  console.log(`Serving ${rootDir} on http://localhost:${port}`);
});
