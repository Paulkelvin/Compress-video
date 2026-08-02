/**
 * Decides how many encoder threads to ask ffmpeg for.
 *
 * This must be set explicitly. Left to itself, x264 picks roughly 1.5× the
 * core count (6 threads on a 4-core machine), but ffmpeg.wasm's multi-threaded
 * core has a fixed pthread pool sized to the core count. The threads beyond the
 * pool never start, and the encode dies partway through the first frame with
 * "null function or function signature mismatch" — a wasm indirect-call failure
 * that gives no hint of its real cause.
 *
 * Staying at or below the reported core count is what keeps encodes alive.
 */

/** Beyond this the pool is not reliably larger than the core count. */
const MAX_THREADS = 8;
/** Used when the browser won't say how many cores it has. */
const FALLBACK_THREADS = 2;

export function resolveThreadCount(hardwareConcurrency?: number): number {
  const reported =
    hardwareConcurrency ??
    (typeof navigator !== "undefined" ? navigator.hardwareConcurrency : undefined);

  if (!reported || !Number.isFinite(reported) || reported < 1) return FALLBACK_THREADS;
  return Math.max(1, Math.min(Math.floor(reported), MAX_THREADS));
}
