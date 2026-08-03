/**
 * Bundles @ffmpeg/ffmpeg's Web Worker into public/ffmpeg/ as a self-contained
 * ES module, served as `classWorkerURL` to FFmpeg.load().
 *
 * We bundle it here rather than letting Next handle
 * `new Worker(new URL(..., import.meta.url))`: under Turbopack with
 * `output: export`, that form emits the worker's *source* file as a static
 * asset — uncompiled, with unresolved bare imports — which 404s and throws the
 * moment the worker starts. Doing it here is bundler-independent and gives a
 * stable, cacheable URL.
 */
import { build } from "esbuild";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");
const outDir = path.join(root, "public", "ffmpeg");

const shared = {
  bundle: true,
  format: "esm",
  target: "es2020",
  platform: "browser",
  minify: true,
  sourcemap: true,
};

async function main() {
  await mkdir(outDir, { recursive: true });

  await build({
    ...shared,
    entryPoints: [
      path.join(root, "node_modules", "@ffmpeg", "ffmpeg", "dist", "esm", "worker.js"),
    ],
    outfile: path.join(outDir, "ffmpeg-class-worker.js"),
  });
  console.log("[build-workers] built ffmpeg-class-worker.js");

  // The FFmpeg class itself, bundled from the ESM sources. Importing
  // "@ffmpeg/ffmpeg" normally resolves to the package's `main`, the prebuilt
  // UMD bundle, which has a build-time `file:///…/dist/esm/classes.js` frozen
  // in as its `import.meta.url`. Everything it resolves against that base —
  // the class worker, and the core URL the pthread workers import — ends up
  // pointing at `file://`, so the Worker constructor rejects it and libx264's
  // threads die on the first frame with "null function or function signature
  // mismatch". Building from dist/esm here keeps `import.meta.url` honest.
  await build({
    ...shared,
    entryPoints: [
      path.join(root, "node_modules", "@ffmpeg", "ffmpeg", "dist", "esm", "index.js"),
    ],
    outfile: path.join(outDir, "ffmpeg-esm.js"),
  });
  console.log("[build-workers] built ffmpeg-esm.js");

  // The image worker, with the jSquash codecs bundled in. Their wasm is not
  // bundled — it is copied to public/codecs and located at runtime, so the
  // bundler never gets a chance to bake in a path that is wrong in the browser.
  await build({
    ...shared,
    entryPoints: [path.join(root, "src", "workers", "image.worker.ts")],
    outfile: path.join(root, "public", "codecs", "image.worker.js"),
    tsconfig: path.join(root, "tsconfig.json"),
    loader: { ".wasm": "file" },
    external: ["*.wasm"],
  });
  console.log("[build-workers] built image.worker.js");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
