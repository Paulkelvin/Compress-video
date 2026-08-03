export const DEFAULT_AUDIO_KBPS = 128;
export const REDUCED_AUDIO_KBPS = 96;
export const SAFETY_MARGIN = 0.04;
/** Below this, x264 can no longer hold acceptable quality — flag as impossible. */
export const MIN_VIDEO_KBPS = 100;

export interface TargetBitratePlan {
  totalKbps: number;
  videoKbps: number;
  audioKbps: number;
  possible: boolean;
}

export function calcTargetBitrateKbps(
  targetSizeMB: number,
  durationSec: number,
  audioKbps: number = DEFAULT_AUDIO_KBPS,
  safetyMargin: number = SAFETY_MARGIN,
): TargetBitratePlan {
  if (durationSec <= 0 || targetSizeMB <= 0) {
    return { totalKbps: 0, videoKbps: 0, audioKbps, possible: false };
  }
  const totalKbps = (targetSizeMB * 8192) / durationSec;
  const safeTotalKbps = totalKbps * (1 - safetyMargin);
  const videoKbps = Math.floor(safeTotalKbps - audioKbps);
  return {
    totalKbps: safeTotalKbps,
    videoKbps,
    audioKbps,
    possible: videoKbps >= MIN_VIDEO_KBPS,
  };
}

/** The average bitrate the source file actually uses, in kbps. */
export function sourceTotalKbps(sizeBytes: number, durationSec: number): number {
  if (durationSec <= 0 || sizeBytes <= 0) return 0;
  return (sizeBytes * 8) / durationSec / 1000;
}

/** Predicted output size in bytes for a given video+audio bitrate plan. */
export function estimateSizeBytes(
  videoKbps: number,
  audioKbps: number,
  durationSec: number,
): number {
  const totalKbps = Math.max(0, videoKbps) + Math.max(0, audioKbps);
  return (totalKbps * durationSec * 1000) / 8;
}

/**
 * Rough bits-per-pixel constants per CRF, calibrated against typical x264
 * "medium" preset output. Used only for the live size estimate shown before
 * encoding — not for anything that needs to be exact.
 */
const BPP_BY_CRF: Array<[crf: number, bpp: number]> = [
  [16, 0.24],
  [18, 0.18],
  [20, 0.14],
  [23, 0.09],
  [26, 0.06],
  [28, 0.045],
  [32, 0.028],
  [36, 0.018],
];

function interpolateBpp(crf: number): number {
  if (crf <= BPP_BY_CRF[0][0]) return BPP_BY_CRF[0][1];
  const last = BPP_BY_CRF[BPP_BY_CRF.length - 1];
  if (crf >= last[0]) return last[1];
  for (let i = 0; i < BPP_BY_CRF.length - 1; i++) {
    const [c0, b0] = BPP_BY_CRF[i];
    const [c1, b1] = BPP_BY_CRF[i + 1];
    if (crf >= c0 && crf <= c1) {
      const t = (crf - c0) / (c1 - c0);
      return b0 + (b1 - b0) * t;
    }
  }
  return 0.09;
}

/** Stand-in when the source doesn't report a frame rate — common for VFR
 * recordings. Treating "unknown" as 1 fps would predict a file ~30x too small. */
export const ASSUMED_FPS = 30;

export function estimateVideoKbpsForCrf(
  crf: number,
  width: number,
  height: number,
  fps: number,
): number {
  const bpp = interpolateBpp(crf);
  const effectiveFps = fps > 0 ? fps : ASSUMED_FPS;
  const pixelsPerSecond = width * height * effectiveFps;
  return (bpp * pixelsPerSecond) / 1000;
}
