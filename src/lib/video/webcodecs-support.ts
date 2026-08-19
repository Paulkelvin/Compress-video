import type { CompressionSettings } from "./types";

let cachedAvailable: boolean | null = null;

/** Hardware-accelerated encode needs the browser's native WebCodecs API. */
export function isWebCodecsAvailable(): boolean {
  if (cachedAvailable !== null) return cachedAvailable;
  cachedAvailable =
    typeof window !== "undefined" &&
    typeof VideoEncoder !== "undefined" &&
    typeof VideoDecoder !== "undefined" &&
    typeof AudioEncoder !== "undefined" &&
    typeof AudioDecoder !== "undefined";
  return cachedAvailable;
}

/**
 * Settings-only eligibility check for the WebCodecs fast path — doesn't need
 * to know about a specific file, so it can gate the choice before probing.
 *
 * v1 scope: H.264 output only (broadest hardware encoder support) and
 * single-pass only ("Most accurate size" stays on the ffmpeg.wasm two-pass
 * path, which this pipeline doesn't implement). Anything mediabunny can't
 * actually handle for a given file (unsupported source codec, no hardware
 * encoder available, etc.) is caught at runtime and falls back to ffmpeg.wasm
 * from there — see useCompressor's runVideoCompress.
 */
export function canUseWebCodecsPath(settings: CompressionSettings): boolean {
  if (settings.speed === "quality") return false;
  const codec = settings.advancedEnabled ? settings.advanced.codec : "h264";
  return codec === "h264";
}
