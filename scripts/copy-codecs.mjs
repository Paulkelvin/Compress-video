/**
 * Copies the jSquash codec wasm into public/codecs so it can be served
 * same-origin and located explicitly at runtime.
 *
 * The codec JS resolves its wasm with `new URL("name.wasm", import.meta.url)`
 * unless `locateFile` is overridden. That is exactly the pattern that broke
 * ffmpeg here — a bundler can bake in a path that is wrong at runtime — so the
 * worker overrides it and points at these copies instead.
 */
import { copyFile, mkdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");
const destDir = path.join(root, "public", "codecs");

/** Source path relative to node_modules/@jsquash, flattened into public/codecs. */
const WASM_FILES = [
  "jpeg/codec/dec/mozjpeg_dec.wasm",
  "jpeg/codec/enc/mozjpeg_enc.wasm",
  "webp/codec/dec/webp_dec.wasm",
  "webp/codec/enc/webp_enc.wasm",
  // The encoder picks between these two entirely different builds at
  // runtime based on whether the browser supports SIMD (@jsquash/webp's
  // encode.js `init()`, via `wasm-feature-detect`) — most modern browsers
  // do, so leaving this one out breaks WebP encoding for most visitors
  // while every test and manual check that happened to run on a
  // non-SIMD path kept working.
  "webp/codec/enc/webp_enc_simd.wasm",
  "avif/codec/dec/avif_dec.wasm",
  "avif/codec/enc/avif_enc.wasm",
  "png/codec/pkg/squoosh_png_bg.wasm",
  "oxipng/codec/pkg/squoosh_oxipng_bg.wasm",
  "resize/lib/resize/pkg/squoosh_resize_bg.wasm",
];

async function main() {
  await mkdir(destDir, { recursive: true });
  for (const relative of WASM_FILES) {
    const src = path.join(root, "node_modules", "@jsquash", relative);
    if (!existsSync(src)) {
      console.warn(`[copy-codecs] missing ${relative}, skipping`);
      continue;
    }
    await copyFile(src, path.join(destDir, path.basename(relative)));
    console.log(`[copy-codecs] copied ${path.basename(relative)}`);
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
