import { preferredUnit } from "@/lib/video/size-units";
import type { ImageFormat, ImageMeta, ImageSettings, MaxDimension } from "./types";

export interface ResolvedImagePlan {
  format: Exclude<ImageFormat, "keep">;
  /** Encoder quality, 0-100. Null when the format is lossless. */
  quality: number | null;
  lossless: boolean;
  /** Longest edge in pixels; 0 keeps the source size. */
  maxEdge: number;
  targetSizeBytes: number | null;
  stripMetadata: boolean;
  chromaSubsample: number;
  avifSpeed: number;
  outputFileName: string;
  estimatedSizeBytes: number;
  alreadyFitsTarget: boolean;
  canReduce: boolean;
  possible: boolean;
  impossibleReason: string | null;
  /** Set when the chosen format cannot carry the source's colour profile. */
  iccWarning: string | null;
}

const QUALITY_BY_LEVEL: Record<ImageSettings["quality"], number> = {
  light: 90,
  balanced: 78,
  maximum: 62,
};

/**
 * The perceptually-lossless default. Above roughly this, MozJPEG output is
 * indistinguishable from the source at 100% zoom while still removing most of
 * the bytes; below it, flat areas start to band.
 */
const LOOKS_IDENTICAL_QUALITY = 85;

const EXTENSIONS: Record<Exclude<ImageFormat, "keep">, string> = {
  jpeg: "jpg",
  webp: "webp",
  avif: "avif",
  png: "png",
};

export const MIME_TYPES: Record<Exclude<ImageFormat, "keep">, string> = {
  jpeg: "image/jpeg",
  webp: "image/webp",
  avif: "image/avif",
  png: "image/png",
};

/** Formats that can carry an ICC profile in what we produce. */
const CARRIES_ICC = new Set(["jpeg", "webp"]);

function resolveFormat(settings: ImageSettings, meta: ImageMeta): Exclude<ImageFormat, "keep"> {
  if (settings.format !== "keep") return settings.format;
  // "Keep original" still has to name something concrete; a source format we
  // cannot write (HEIC, GIF, BMP) falls back to what the content suggests.
  const source = meta.format.toLowerCase();
  if (source === "jpeg" || source === "jpg") return "jpeg";
  if (source === "png") return "png";
  if (source === "webp") return "webp";
  if (source === "avif") return "avif";
  return meta.recommendedFormat;
}

function resolveMaxEdge(maxDimension: MaxDimension, meta: ImageMeta): number {
  if (maxDimension === "original") return 0;
  const longest = Math.max(meta.width, meta.height);
  // Never enlarge.
  return maxDimension >= longest ? 0 : maxDimension;
}

/**
 * Rough bytes-per-pixel at a given quality, used only for the estimate shown
 * before encoding. The real size comes from actually encoding.
 */
function estimateBytesPerPixel(format: string, quality: number, isPhoto: boolean): number {
  const base = isPhoto ? 1 : 0.55;
  switch (format) {
    case "jpeg":
      return base * (0.02 + Math.pow(quality / 100, 3.2) * 0.55);
    case "webp":
      return base * (0.015 + Math.pow(quality / 100, 3.2) * 0.4);
    case "avif":
      return base * (0.008 + Math.pow(quality / 100, 3.2) * 0.25);
    case "png":
      return isPhoto ? 2.2 : 0.5;
    default:
      return 0.3;
  }
}

export function resolveImagePlan(meta: ImageMeta, settings: ImageSettings): ResolvedImagePlan {
  let format = resolveFormat(settings, meta);

  // PNG has no quality dial — oxipng only re-packs, it never re-quantises —
  // so it can never be aimed at a byte target. When PNG was never actually
  // chosen, only inherited from "keep original" because the source happens
  // to be a PNG, forcing a choice onto someone who never made one is the
  // wrong trade: reach for the recommended lossy format instead and explain
  // it after the fact (ImageResultPanel's "saved as X rather than Y"),
  // rather than blocking with an explanation upfront. An explicit PNG
  // pick in Advanced settings is a real choice and is left alone.
  const pngWasImplicit = settings.format === "keep" && format === "png";
  if (pngWasImplicit && settings.mode === "targetSize") {
    format = meta.recommendedFormat;
  }

  const maxEdge = resolveMaxEdge(settings.maxDimension, meta);

  const scale = maxEdge > 0 ? maxEdge / Math.max(meta.width, meta.height) : 1;
  const outWidth = Math.max(1, Math.round(meta.width * scale));
  const outHeight = Math.max(1, Math.round(meta.height * scale));

  // Two different reasons land on the same "no quality dial" outcome, and a
  // fix for one does nothing for the other: asking for every pixel identical
  // is a choice the fidelity control makes; PNG being lossless here — oxipng
  // only rewrites it, it never re-quantises — is a property of the format
  // and stays true no matter what fidelity is set to.
  const trueLosslessRequested = settings.fidelity === "identical";
  const formatIsLossless = format === "png";
  const losslessRequested = trueLosslessRequested || formatIsLossless;

  let quality: number | null;
  if (losslessRequested) {
    quality = null;
  } else if (settings.mode === "quality") {
    quality = settings.fidelity === "looksIdentical" && settings.quality === "light"
      ? LOOKS_IDENTICAL_QUALITY
      : QUALITY_BY_LEVEL[settings.quality];
  } else {
    // Target-size mode searches for this; the starting point only seeds the
    // estimate shown before the user commits.
    quality = LOOKS_IDENTICAL_QUALITY;
  }

  let possible = true;
  let impossibleReason: string | null = null;
  const targetSizeBytes = settings.mode === "targetSize" ? settings.targetSizeBytes : null;

  if (settings.mode === "targetSize") {
    if (!targetSizeBytes || targetSizeBytes <= 0) {
      possible = false;
      impossibleReason = "Enter the size you need and we'll aim just under it.";
    } else if (formatIsLossless) {
      possible = false;
      impossibleReason =
        "PNG doesn't have a quality dial to trade off, so it can't be aimed at a size — it can only be losslessly re-packed, whatever that comes to. Choose JPEG or WebP above to hit a size, or switch to \"No size in mind\" to just shrink it as much as PNG allows.";
    } else if (trueLosslessRequested) {
      possible = false;
      impossibleReason =
        "Keeping every pixel identical means the size is whatever it comes to — it can't be aimed at a number. Switch to \"Keep it looking identical\" to hit a size.";
    }
  }

  const estimatedSizeBytes = Math.round(
    outWidth *
      outHeight *
      estimateBytesPerPixel(format, quality ?? 100, meta.content === "photo") *
      (losslessRequested && format !== "png" ? 3 : 1),
  );

  // Gated on maxEdge === 0 for the same reason the never-larger check in the
  // worker is: a requested resize means the original is not a substitute for
  // the output just because it already happens to be small enough.
  const alreadyFitsTarget =
    maxEdge === 0 && targetSizeBytes != null && meta.sizeBytes <= targetSizeBytes;

  // Resizing always shrinks a file, so only the same-pixels case can be futile.
  //
  // In target-size mode the question is simply whether the ask is below what we
  // already have: the quality search decides what is actually achievable, and
  // the never-larger rule catches the case where it isn't. The estimate above
  // is far too crude to veto a compression on — it is a formula, not an encode,
  // and getting it wrong here hides the Compress button on a file that would
  // have shrunk perfectly well.
  const canReduce =
    maxEdge > 0 ||
    (settings.mode === "targetSize"
      ? targetSizeBytes != null && targetSizeBytes < meta.sizeBytes
      : estimatedSizeBytes < meta.sizeBytes * 0.97);

  const iccWarning =
    meta.hasIccProfile && !settings.advanced.stripMetadata && !CARRIES_ICC.has(format)
      ? "This photo carries a colour profile that AVIF files here can't hold onto, so colours may shift slightly. JPEG or WebP will keep it."
      : null;

  const baseName = meta.fileName.replace(/\.[^./]+$/, "") || "image";

  return {
    format,
    quality,
    lossless: losslessRequested,
    maxEdge,
    targetSizeBytes,
    stripMetadata: settings.advancedEnabled && settings.advanced.stripMetadata,
    chromaSubsample: settings.advancedEnabled ? settings.advanced.chromaSubsample : 2,
    avifSpeed: settings.advancedEnabled ? settings.advanced.avifSpeed : 6,
    outputFileName: `${baseName}-smaller.${EXTENSIONS[format]}`,
    estimatedSizeBytes,
    alreadyFitsTarget,
    canReduce,
    possible,
    impossibleReason,
    iccWarning,
  };
}

/** About half the current size, rounded to something a person would type. */
export function defaultImageTargetBytes(sourceBytes: number): number {
  const KB = 1024;
  const MB = 1024 * KB;
  if (sourceBytes <= 0) return 500 * KB;
  const half = Math.max(sourceBytes / 2, 20 * KB);
  if (half < MB) return Math.round(half / (10 * KB)) * 10 * KB;
  return Math.round(half / (0.5 * MB)) * 0.5 * MB;
}

export function defaultImageSettings(sourceBytes: number): Pick<ImageSettings, "targetSizeBytes" | "sizeUnit"> {
  const targetSizeBytes = defaultImageTargetBytes(sourceBytes);
  return { targetSizeBytes, sizeUnit: preferredUnit(targetSizeBytes) };
}
