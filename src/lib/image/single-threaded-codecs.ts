/**
 * Forces the single-threaded build of AVIF encoding and PNG optimisation,
 * bypassing @jsquash's own runtime auto-detection.
 *
 * Both packages pick a multi-threaded build automatically whenever the
 * environment looks capable of it — and this app's environment always does:
 * it runs cross-origin isolated (for ffmpeg.wasm's own threading) inside a
 * dedicated Worker with `navigator.hardwareConcurrency > 1` on virtually any
 * real device. So the "fast path" is actually always the path taken, and it
 * was never wired up: it needs extra files (a pthread `.worker.js` sidecar
 * for AVIF, an entirely different wasm-bindgen-rayon thread pool for
 * oxipng) that were never shipped, so every encode silently 404s and then
 * fails to parse the 404 page as WebAssembly. That's confirmed, not assumed
 * — this is the fix for exactly that failure.
 *
 * Multi-threading here only ever bought speed, never correctness, so rather
 * than take on a second class of nested-worker plumbing (the same shape of
 * bug that took real effort to track down in ffmpeg.wasm's own loader),
 * this reaches past @jsquash's dispatcher for the single-threaded build
 * directly — the same one used whenever detection *doesn't* pick MT, so it
 * is exactly as tested and supported, just always chosen instead of
 * sometimes.
 */
import avifEncoderFactory from "@jsquash/avif/codec/enc/avif_enc.js";
import { initEmscriptenModule } from "@jsquash/avif/utils.js";
import { defaultOptions as avifDefaultOptions } from "@jsquash/avif/meta.js";
import initOxipngWasm, { optimise as oxipngOptimise } from "@jsquash/oxipng/codec/pkg/squoosh_oxipng.js";
import { defaultOptions as oxipngDefaultOptions } from "@jsquash/oxipng/meta.js";

type AvifOptions = Partial<typeof avifDefaultOptions>;
type OxipngOptions = Partial<typeof oxipngDefaultOptions>;

let avifModulePromise: ReturnType<typeof initEmscriptenModule> | null = null;

export function initAvifEncode(options: { locateFile: (path: string) => string }): Promise<unknown> {
  avifModulePromise ??= initEmscriptenModule(avifEncoderFactory, undefined, options);
  return avifModulePromise;
}

export async function encodeAvif(image: ImageData, options: AvifOptions = {}): Promise<ArrayBuffer> {
  if (!avifModulePromise) throw new Error("AVIF encoder used before init");
  const avifModule = await avifModulePromise;
  const resolved = { ...avifDefaultOptions, ...options };
  const output = avifModule.encode(new Uint8Array(image.data.buffer), image.width, image.height, resolved);
  if (!output) throw new Error("Couldn't encode this as AVIF.");
  return output.buffer as ArrayBuffer;
}

let oxipngReadyPromise: Promise<unknown> | null = null;

export function initOxipng(wasmUrl: string): Promise<unknown> {
  oxipngReadyPromise ??= initOxipngWasm(wasmUrl);
  return oxipngReadyPromise;
}

/** Re-packs an already-encoded PNG; this app never calls the raw-ImageData
 * form, so only that path is carried over. */
export async function optimisePng(png: ArrayBuffer, options: OxipngOptions = {}): Promise<ArrayBuffer> {
  if (!oxipngReadyPromise) throw new Error("oxipng used before init");
  await oxipngReadyPromise;
  const resolved = { ...oxipngDefaultOptions, ...options };
  const result = oxipngOptimise(new Uint8Array(png), resolved.level, resolved.interlace, resolved.optimiseAlpha);
  return result.buffer as ArrayBuffer;
}
