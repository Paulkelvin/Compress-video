/**
 * ffmpeg reports progress on stderr as `time=HH:MM:SS.ms`. We parse that
 * against a known target duration rather than using the core's built-in
 * progress event, which is only accurate when input and output durations
 * match — trimming and two-pass encoding both break that assumption.
 */

const TIME_RE = /time=\s*(-?)(\d+):(\d{2}):(\d{2}(?:\.\d+)?)/;
const DURATION_RE = /Duration:\s*(\d+):(\d{2}):(\d{2}(?:\.\d+)?)/;

export function parseTimestamp(line: string, re: RegExp): number | null {
  const match = re.exec(line);
  if (!match) return null;
  const negative = match.length > 4 && match[1] === "-";
  const offset = match.length > 4 ? 1 : 0;
  const hours = Number(match[offset + 1]);
  const minutes = Number(match[offset + 2]);
  const seconds = Number(match[offset + 3]);
  if (!Number.isFinite(hours) || !Number.isFinite(minutes) || !Number.isFinite(seconds)) {
    return null;
  }
  const total = hours * 3600 + minutes * 60 + seconds;
  return negative ? -total : total;
}

/** Seconds of output written so far, from an ffmpeg stderr progress line. */
export function parseProgressTimeSec(line: string): number | null {
  const value = parseTimestamp(line, TIME_RE);
  if (value == null || value < 0) return null;
  return value;
}

/** Total duration, from an ffmpeg stderr `Duration:` header line. */
export function parseDurationSec(line: string): number | null {
  return parseTimestamp(line, DURATION_RE);
}

export interface EtaTracker {
  /** Feeds an observed progress fraction; returns seconds remaining, or null. */
  update(fraction: number, nowMs: number): number | null;
  reset(nowMs: number): void;
}

export function createEtaTracker(): EtaTracker {
  let startMs: number | null = null;
  let lastFraction = 0;

  return {
    reset(nowMs: number) {
      startMs = nowMs;
      lastFraction = 0;
    },
    update(fraction: number, nowMs: number): number | null {
      if (startMs == null) startMs = nowMs;
      // Progress can stall or jitter backwards between passes; ignore those.
      if (fraction <= lastFraction || fraction <= 0.01) return null;
      lastFraction = fraction;
      const elapsedMs = nowMs - startMs;
      if (elapsedMs < 1500) return null;
      const totalEstimateMs = elapsedMs / fraction;
      return Math.max(0, (totalEstimateMs - elapsedMs) / 1000);
    },
  };
}
