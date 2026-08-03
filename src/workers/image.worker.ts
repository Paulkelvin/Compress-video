/// <reference lib="webworker" />
/**
 * Image decoding and encoding, off the main thread.
 *
 * Bundled ahead of time by scripts/build-workers.mjs and loaded from a fixed
 * URL, for the same reason as the ffmpeg worker: letting a bundler resolve the
 * codec wasm produced paths that were wrong at runtime. Every codec here is
 * told explicitly where its wasm lives.
 */
import decodeJpeg, { init as initJpegDecode } from "@jsquash/jpeg/decode";
import encodeJpeg, { init as initJpegEncode } from "@jsquash/jpeg/encode";
import decodePng, { init as initPngDecode } from "@jsquash/png/decode";
import encodePng, { init as initPngEncode } from "@jsquash/png/encode";
import decodeWebp, { init as initWebpDecode } from "@jsquash/webp/decode";
import encodeWebp, { init as initWebpEncode } from "@jsquash/webp/encode";
import decodeAvif, { init as initAvifDecode } from "@jsquash/avif/decode";
import resize, { initResize } from "@jsquash/resize";
// Bypasses @jsquash's own multi-threaded/SIMD auto-detection for AVIF encode
// and PNG optimisation — see single-threaded-codecs.ts for why.
import {
  encodeAvif,
  initAvifEncode,
  initOxipng,
  optimisePng,
} from "@/lib/image/single-threaded-codecs";

import { analyseContent, recommendFormat } from "@/lib/image/detect";
import {
  extractIccProfile,
  findExifPayload,
  readOrientation,
  withNormalisedOrientation,
  injectJpegMetadata,
} from "@/lib/image/jpeg-metadata";
import { applyOrientation } from "@/lib/image/orientation";
import { MIME_TYPES, resolveImagePlan, type ResolvedImagePlan } from "@/lib/image/plan";
import { injectWebpIcc } from "@/lib/image/webp-metadata";
import type { ImageMeta, ImageSettings } from "@/lib/image/types";

const CODEC_BASE = "/codecs";
const ctx = self as unknown as DedicatedWorkerGlobalScope;

/** Emscripten codecs take a locateFile hook; wasm-bindgen ones take a URL. */
const emscriptenOptions = { locateFile: (path: string) => `${CODEC_BASE}/${path}` };
const wasmUrl = (name: string) => `${CODEC_BASE}/${name}`;

const initialised = new Set<string>();
async function once(key: string, run: () => Promise<unknown>): Promise<void> {
  if (initialised.has(key)) return;
  await run();
  initialised.add(key);
}

// --- decoding --------------------------------------------------------------

function sniffFormat(bytes: Uint8Array): string {
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8) return "jpeg";
  if (bytes.length > 8 && bytes[0] === 0x89 && bytes[1] === 0x50) return "png";
  if (bytes.length > 12 && String.fromCharCode(...bytes.subarray(8, 12)) === "WEBP") return "webp";
  if (bytes.length > 12 && String.fromCharCode(...bytes.subarray(4, 8)) === "ftyp") {
    const brand = String.fromCharCode(...bytes.subarray(8, 12));
    if (brand.startsWith("avif") || brand.startsWith("avis")) return "avif";
    return "heic";
  }
  if (bytes.length > 3 && String.fromCharCode(...bytes.subarray(0, 3)) === "GIF") return "gif";
  return "unknown";
}

/** A GIF with more than one image descriptor is animated. */
function isAnimatedGif(bytes: Uint8Array): boolean {
  let frames = 0;
  for (let i = 0; i < bytes.length - 1; i++) {
    if (bytes[i] === 0x00 && bytes[i + 1] === 0x2c) frames++;
    if (frames > 1) return true;
  }
  return false;
}

/**
 * Falls back to the browser's own decoders for anything jSquash can't read —
 * HEIC on Safari, for instance. `imageOrientation: "none"` keeps EXIF rotation
 * out of it, since we apply that ourselves from the tag.
 */
async function decodeViaBrowser(blob: Blob): Promise<ImageData> {
  const bitmap = await createImageBitmap(blob, { imageOrientation: "none" });
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Couldn't read this image.");
  context.drawImage(bitmap, 0, 0);
  const image = context.getImageData(0, 0, bitmap.width, bitmap.height);
  bitmap.close();
  return image;
}

async function decodeImage(bytes: Uint8Array, format: string, blob: Blob): Promise<ImageData> {
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);

  switch (format) {
    case "jpeg":
      await once("jpeg-dec", () => initJpegDecode(emscriptenOptions));
      // Counter-intuitively, `preserveOrientation: true` means the decoder
      // *applies* the EXIF rotation for you — measured, not assumed. We want
      // the raw pixels so one code path handles every source format, including
      // those decoded by the browser, so this stays false.
      return decodeJpeg(buffer as ArrayBuffer, { preserveOrientation: false });
    case "png":
      await once("png-dec", () => initPngDecode(wasmUrl("squoosh_png_bg.wasm")));
      return decodePng(buffer as ArrayBuffer);
    case "webp":
      await once("webp-dec", () => initWebpDecode(emscriptenOptions));
      return decodeWebp(buffer as ArrayBuffer);
    case "avif": {
      await once("avif-dec", () => initAvifDecode(emscriptenOptions));
      const decoded = await decodeAvif(buffer as ArrayBuffer);
      if (!decoded) throw new Error("Couldn't read this AVIF image.");
      return decoded;
    }
    default:
      return decodeViaBrowser(blob);
  }
}

// --- encoding --------------------------------------------------------------

async function encodeAt(
  image: ImageData,
  plan: ResolvedImagePlan,
  quality: number,
): Promise<Uint8Array> {
  switch (plan.format) {
    case "jpeg": {
      await once("jpeg-enc", () => initJpegEncode(emscriptenOptions));
      const buffer = await encodeJpeg(image, {
        quality,
        // 4:4:4 keeps colour detail where the picture needs it; the default
        // 4:2:0 smears coloured text badly.
        chroma_subsample: plan.chromaSubsample,
        auto_subsample: plan.chromaSubsample === 2,
        progressive: true,
      });
      return new Uint8Array(buffer);
    }
    case "webp": {
      await once("webp-enc", () => initWebpEncode(emscriptenOptions));
      const buffer = await encodeWebp(image, {
        quality,
        lossless: plan.lossless ? 1 : 0,
        // Keeps fully transparent pixels' colour data, which matters when a
        // logo is later composited on a different background.
        exact: plan.lossless ? 1 : 0,
      });
      return new Uint8Array(buffer);
    }
    case "avif": {
      await once("avif-enc", () => initAvifEncode(emscriptenOptions));
      const buffer = await encodeAvif(image, { quality, speed: plan.avifSpeed });
      return new Uint8Array(buffer);
    }
    case "png": {
      await once("png-enc", () => initPngEncode(wasmUrl("squoosh_png_bg.wasm")));
      const encoded = new Uint8Array(await encodePng(image));
      await once("oxipng", () => initOxipng(wasmUrl("squoosh_oxipng_bg.wasm")));
      // Level 2 is where oxipng stops paying for itself on large images.
      const optimised = await optimisePng(encoded.buffer as ArrayBuffer, { level: 2 });
      return new Uint8Array(optimised);
    }
  }
}

/** Re-attaches whatever metadata the output format can carry. */
function withMetadata(
  bytes: Uint8Array,
  plan: ResolvedImagePlan,
  metadata: { exif: Uint8Array | null; icc: Uint8Array | null },
): Uint8Array {
  if (plan.stripMetadata) return bytes;
  if (plan.format === "jpeg") {
    return injectJpegMetadata(bytes, {
      exif: metadata.exif ? withNormalisedOrientation(metadata.exif) : null,
      icc: metadata.icc,
    });
  }
  if (plan.format === "webp") return injectWebpIcc(bytes, metadata.icc);
  return bytes;
}

/**
 * Finds the quality that lands just under the target.
 *
 * Encoding is fast enough that a handful of attempts is imperceptible, and it
 * beats any formula: actual output size depends on the picture, not just the
 * pixel count.
 */
const SEARCH_ATTEMPTS = 7;
const MIN_QUALITY = 30;
const MAX_QUALITY = 96;

async function searchForTarget(
  image: ImageData,
  plan: ResolvedImagePlan,
  targetBytes: number,
  metadata: { exif: Uint8Array | null; icc: Uint8Array | null },
): Promise<{ bytes: Uint8Array; quality: number; attempts: number }> {
  let low = MIN_QUALITY;
  let high = MAX_QUALITY;
  let best: { bytes: Uint8Array; quality: number } | null = null;
  let attempts = 0;

  for (let i = 0; i < SEARCH_ATTEMPTS; i++) {
    const quality = Math.round((low + high) / 2);
    const encoded = withMetadata(await encodeAt(image, plan, quality), plan, metadata);
    attempts++;

    if (encoded.length <= targetBytes) {
      // Under target: remember it and try for better quality.
      if (!best || quality > best.quality) best = { bytes: encoded, quality };
      low = quality + 1;
    } else {
      high = quality - 1;
    }
    if (low > high) break;
  }

  if (best) return { ...best, attempts };

  // Nothing fitted: hand back the smallest we can make rather than failing, and
  // let the caller report that it came up short.
  const floor = withMetadata(await encodeAt(image, plan, MIN_QUALITY), plan, metadata);
  return { bytes: floor, quality: MIN_QUALITY, attempts: attempts + 1 };
}

// --- messages --------------------------------------------------------------

interface ProbeRequest {
  type: "probe";
  id: string;
  file: File;
}

interface CompressRequest {
  type: "compress";
  id: string;
  file: File;
  meta: ImageMeta;
  settings: ImageSettings;
}

type Request = ProbeRequest | CompressRequest;

async function handleProbe(request: ProbeRequest) {
  const { id, file } = request;
  const bytes = new Uint8Array(await file.arrayBuffer());
  const format = sniffFormat(bytes);

  if (format === "heic") {
    // Safari can decode these; nothing else can, and there is no HEIC decoder
    // in jSquash to fall back on.
    try {
      await createImageBitmap(new Blob([bytes as BlobPart]));
    } catch {
      throw new Error(
        "This is a HEIC photo, which this browser can't open. On an iPhone, sharing it or " +
          "setting Camera > Formats to \"Most Compatible\" gives you a JPEG that works.",
      );
    }
  }

  // Checked before decoding, for two reasons: the answer is in the file's
  // structure rather than its pixels, and telling someone now beats letting
  // them pick settings for a file we are going to decline anyway.
  if (format === "gif" && isAnimatedGif(bytes)) {
    throw new Error(
      "This is an animated GIF. Every codec here would flatten it to a single frame, so it's been " +
        "left alone.",
    );
  }

  const orientation = format === "jpeg" ? readOrientation(bytes) : 1;
  const image = await decodeImage(bytes, format, file);
  const oriented = applyOrientation(image, orientation);
  const analysis = analyseContent(oriented);
  const recommendation = recommendFormat(analysis);

  const meta: ImageMeta = {
    fileName: file.name,
    sizeBytes: file.size,
    width: oriented.width,
    height: oriented.height,
    format,
    orientation,
    hasIccProfile: format === "jpeg" ? extractIccProfile(bytes) !== null : false,
    hasExif: format === "jpeg" ? findExifPayload(bytes) !== null : false,
    hasTransparency: analysis.hasTransparency,
    content: analysis.content,
    uniqueColours: analysis.uniqueColours,
    recommendedFormat: recommendation.format,
    recommendationReason: recommendation.reason,
    // Anything that gets this far is a still: animation is refused above.
    isAnimated: false,
  };

  console.log(
    `[image] ${file.name}: ${meta.width}x${meta.height} ${format} orientation=${orientation} ` +
      `icc=${meta.hasIccProfile} content=${analysis.content} colours=${analysis.uniqueColours} ` +
      `edges=${analysis.hardEdgeRatio.toFixed(3)}`,
  );

  ctx.postMessage({ type: "probed", id, meta });
}

async function handleCompress(request: CompressRequest) {
  const { id, file, meta, settings } = request;
  const started = performance.now();

  const plan = resolveImagePlan(meta, settings);
  if (!plan.possible) {
    throw new Error(plan.impossibleReason ?? "These settings can't produce a usable image.");
  }

  const bytes = new Uint8Array(await file.arrayBuffer());

  // Probing already declines these, so reaching here means meta came from
  // somewhere else. Belt and braces: flattening an animation silently is the
  // one outcome worth guarding twice.
  if (meta.isAnimated) {
    throw new Error(
      "This is an animated GIF. Every codec here would flatten it to a single frame, so it's been " +
        "left alone.",
    );
  }

  const icc = plan.stripMetadata ? null : extractIccProfile(bytes);
  const exif = plan.stripMetadata ? null : findExifPayload(bytes);

  let image = await decodeImage(bytes, meta.format, file);
  image = applyOrientation(image, meta.orientation);

  if (plan.maxEdge > 0) {
    await once("resize", () => initResize(wasmUrl("squoosh_resize_bg.wasm")));
    const scale = plan.maxEdge / Math.max(image.width, image.height);
    image = await resize(image, {
      width: Math.max(1, Math.round(image.width * scale)),
      height: Math.max(1, Math.round(image.height * scale)),
      // Lanczos keeps detail that a bilinear shrink would smear.
      method: "lanczos3",
    });
  }

  let encoded: Uint8Array;
  let attempts = 1;

  if (plan.targetSizeBytes != null && !plan.lossless) {
    const search = await searchForTarget(image, plan, plan.targetSizeBytes, { exif, icc });
    encoded = search.bytes;
    attempts = search.attempts;
  } else {
    encoded = withMetadata(
      await encodeAt(image, plan, plan.quality ?? 100),
      plan,
      { exif, icc },
    );
  }

  const encodeMs = performance.now() - started;

  // The same rule as video: a compressor that returns something larger has
  // failed. Only when the output is the same picture, though — a resize is a
  // change the user asked for, and the original is no substitute for it.
  const contentPreserved = plan.maxEdge === 0;
  if (contentPreserved && encoded.length >= file.size) {
    console.warn(
      `[image] ${file.name}: output ${encoded.length}B >= source ${file.size}B — returning the original`,
    );
    ctx.postMessage(
      {
        type: "result",
        id,
        data: bytes,
        fileName: file.name,
        mimeType: file.type || "image/jpeg",
        width: meta.width,
        height: meta.height,
        format: meta.format,
        keptOriginal: true,
        iccDropped: false,
        attempts,
        encodeMs,
      },
      [bytes.buffer as ArrayBuffer],
    );
    return;
  }

  console.log(
    `[image] ${file.name}: ${file.size}B -> ${encoded.length}B as ${plan.format} ` +
      `in ${encodeMs.toFixed(0)}ms over ${attempts} attempt(s)`,
  );

  const buffer = encoded.buffer.slice(
    encoded.byteOffset,
    encoded.byteOffset + encoded.byteLength,
  ) as ArrayBuffer;

  ctx.postMessage(
    {
      type: "result",
      id,
      data: new Uint8Array(buffer),
      fileName: plan.outputFileName,
      mimeType: MIME_TYPES[plan.format],
      width: image.width,
      height: image.height,
      format: plan.format,
      keptOriginal: false,
      iccDropped: icc !== null && plan.iccWarning !== null,
      attempts,
      encodeMs,
    },
    [buffer],
  );
}

ctx.onmessage = async (event: MessageEvent<Request>) => {
  const request = event.data;
  try {
    if (request.type === "probe") await handleProbe(request);
    else await handleCompress(request);
  } catch (error) {
    ctx.postMessage({
      type: "error",
      id: request.id,
      message: error instanceof Error ? error.message : "Couldn't process this image.",
    });
  }
};
