// Copies the ffmpeg.wasm multi-threaded core into public/ffmpeg so it can be
// served same-origin (required under COEP: require-corp) and loaded via
// toBlobURL at runtime. Runs on `npm install` (postinstall) so the files are
// always present before `next build`, without committing a 32MB wasm blob.
import { copyFile, mkdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");

// The ESM build, not the UMD one: FFmpeg spawns its class worker with
// `type: "module"`, where `importScripts` does not exist. The UMD core can
// only be loaded via importScripts, so it fails there with
// "failed to import ffmpeg-core.js". The ESM core default-exports the factory
// the module path expects.
const sourceDir = path.join(root, "node_modules", "@ffmpeg", "core-mt", "dist", "esm");
const destDir = path.join(root, "public", "ffmpeg");

const files = ["ffmpeg-core.js", "ffmpeg-core.wasm", "ffmpeg-core.worker.js"];

async function main() {
  if (!existsSync(sourceDir)) {
    console.warn(`[copy-ffmpeg-core] source not found at ${sourceDir}, skipping`);
    return;
  }
  await mkdir(destDir, { recursive: true });
  for (const file of files) {
    const src = path.join(sourceDir, file);
    const dest = path.join(destDir, file);
    if (!existsSync(src)) {
      console.warn(`[copy-ffmpeg-core] missing ${src}, skipping`);
      continue;
    }
    await copyFile(src, dest);
    console.log(`[copy-ffmpeg-core] copied ${file}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
