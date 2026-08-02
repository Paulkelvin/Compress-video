import {
  DEFAULT_AUDIO_KBPS,
  REDUCED_AUDIO_KBPS,
  MIN_VIDEO_KBPS,
  calcTargetBitrateKbps,
  estimateSizeBytes,
  estimateVideoKbpsForCrf,
  sourceTotalKbps,
} from "./bitrate";
import { getPresetById } from "./presets";
import { isAudioCopyCompatible } from "./probe";
import { resolveThreadCount } from "./threads";
import type { CompressionSettings, VideoCodec, VideoMeta } from "./types";

export type AudioAction = "copy" | "reencode" | "remove";
export type OutputContainer = "mp4" | "webm";

export interface ResolvedPlan {
  useTwoPass: boolean;
  crf: number | null;
  videoKbps: number | null;
  codec: VideoCodec;
  container: OutputContainer;
  presetSpeed: string;
  /** Explicit encoder thread count — see threads.ts for why this is required. */
  threads: number;
  /** Target height in pixels; 0 means keep the source resolution. */
  height: number;
  targetFps: number | null;
  forceCfr: boolean;
  audioAction: AudioAction;
  audioKbps: number | null;
  trim: { startSec: number; endSec: number } | null;
  effectiveDurationSec: number;
  outputFileName: string;
  estimatedSizeBytes: number;
  /** The size limit being aimed at, when there is one. */
  targetSizeBytes: number | null;
  /** True when the source already fits the chosen destination. */
  alreadyFitsTarget: boolean;
  possible: boolean;
  impossibleReason: string | null;
}

const UNKNOWN_DURATION_REASON =
  "We couldn't work out how long this video is, so we can't aim for an exact size. Pick a quality level instead — that still works.";

const QUALITY_CRF_MAP: Record<CompressionSettings["quality"], number> = {
  light: 20,
  balanced: 23,
  maximum: 28,
};

const RESOLUTION_HEIGHT_MAP: Record<CompressionSettings["resolution"], number> = {
  original: 0,
  "1080p": 1080,
  "720p": 720,
  "480p": 480,
};

function resolveHeight(
  requested: CompressionSettings["resolution"],
  sourceHeight: number,
  cap?: CompressionSettings["resolution"],
): number {
  let target = RESOLUTION_HEIGHT_MAP[requested];
  if (cap) {
    const capHeight = RESOLUTION_HEIGHT_MAP[cap];
    if (target === 0 || target > capHeight) target = capHeight;
  }
  // Never upscale: if the source is already smaller than the target, keep it as-is.
  if (target > 0 && sourceHeight > 0 && target >= sourceHeight) return 0;
  return target;
}

export function resolvePlan(meta: VideoMeta, settings: CompressionSettings): ResolvedPlan {
  const trim = settings.trim;
  const effectiveDurationSec = trim ? trim.endSec - trim.startSec : meta.durationSec;

  const codec: VideoCodec = settings.advancedEnabled ? settings.advanced.codec : "h264";
  const container: OutputContainer = codec === "vp9" ? "webm" : "mp4";
  const presetSpeed = settings.advancedEnabled ? settings.advanced.presetSpeed : "veryfast";

  const forceCfr = meta.isVFR || settings.fps !== "original";
  const targetFps = settings.fps === "original" ? null : settings.fps;

  let audioAction: AudioAction;
  let audioKbps: number | null = null;
  if (settings.audioMode === "remove" || !meta.hasAudio) {
    audioAction = "remove";
  } else if (settings.audioMode === "reduce") {
    audioAction = "reencode";
    audioKbps = REDUCED_AUDIO_KBPS;
  } else if (isAudioCopyCompatible(meta, container)) {
    audioAction = "copy";
  } else {
    audioAction = "reencode";
    audioKbps = DEFAULT_AUDIO_KBPS;
  }
  const audioKbpsForSizing = audioAction === "remove" ? 0 : audioKbps ?? DEFAULT_AUDIO_KBPS;

  let useTwoPass = false;
  let crf: number | null = null;
  let videoKbps: number | null = null;
  let possible = true;
  let impossibleReason: string | null = null;
  let resolutionCap: CompressionSettings["resolution"] | undefined;
  let targetSizeBytes: number | null = null;

  /**
   * Solving purely for a target size will happily pick a *higher* bitrate than
   * the source when the file is already small — a 900 KB clip sent to a 16 MB
   * destination would be re-encoded up to 16 MB. Nobody wants a compressor
   * that makes files bigger, so the source's own bitrate is the ceiling.
   */
  const sourceKbps = sourceTotalKbps(meta.sizeBytes, meta.durationSec);
  const capToSource = (kbps: number): number => {
    if (sourceKbps <= 0) return kbps;
    const sourceVideoKbps = Math.max(sourceKbps - audioKbpsForSizing, MIN_VIDEO_KBPS);
    return Math.min(kbps, Math.floor(sourceVideoKbps));
  };

  if (settings.mode === "quality") {
    crf = settings.advancedEnabled ? settings.advanced.crf : QUALITY_CRF_MAP[settings.quality];
  } else if (settings.mode === "targetSize") {
    const targetSizeMB = settings.targetSizeMB ?? 0;
    if (effectiveDurationSec <= 0) {
      // Solving for a bitrate means dividing by the duration; without one we
      // cannot aim at a size at all, though a quality-based encode still works.
      possible = false;
      impossibleReason = UNKNOWN_DURATION_REASON;
    } else {
      const bitratePlan = calcTargetBitrateKbps(
        targetSizeMB,
        effectiveDurationSec,
        audioKbpsForSizing,
      );
      videoKbps = capToSource(Math.max(bitratePlan.videoKbps, 0));
      targetSizeBytes = targetSizeMB * 1024 * 1024;
      useTwoPass = true;
      possible = bitratePlan.possible;
      if (!possible) {
        impossibleReason =
          "That target size is too small for this video's length. Try trimming it shorter, or choose a bigger target.";
      }
    }
  } else {
    const preset = settings.presetId ? getPresetById(settings.presetId) : undefined;
    if (!preset) {
      crf = QUALITY_CRF_MAP.balanced;
    } else if (preset.kind === "size") {
      if (effectiveDurationSec <= 0) {
        possible = false;
        impossibleReason = UNKNOWN_DURATION_REASON;
      } else {
        const bitratePlan = calcTargetBitrateKbps(
          preset.targetSizeMB ?? 0,
          effectiveDurationSec,
          audioKbpsForSizing,
        );
        videoKbps = capToSource(Math.max(bitratePlan.videoKbps, 0));
        targetSizeBytes = (preset.targetSizeMB ?? 0) * 1024 * 1024;
        useTwoPass = true;
        possible = bitratePlan.possible;
        if (!possible) {
          impossibleReason = `This video is too long to fit under ${preset.targetSizeMB} MB (${preset.label}) at a watchable quality. Try trimming it shorter.`;
        }
      }
    } else {
      videoKbps = capToSource(preset.videoKbps ?? 4000);
      resolutionCap = preset.resolutionCap;
    }
  }

  const height = resolveHeight(settings.resolution, meta.height, resolutionCap);

  const estimatedSizeBytes =
    crf != null
      ? estimateSizeBytes(
          estimateVideoKbpsForCrf(
            crf,
            height > 0 ? Math.round((height * (meta.width || 16)) / (meta.height || 9)) : meta.width || 1280,
            height > 0 ? height : meta.height || 720,
            targetFps ?? meta.fps,
          ),
          audioKbpsForSizing,
          effectiveDurationSec,
        )
      : estimateSizeBytes(videoKbps ?? 0, audioKbpsForSizing, effectiveDurationSec);

  const baseName = meta.fileName.replace(/\.[^./]+$/, "") || "video";
  const outputFileName = `${baseName}-compressed.${container}`;

  return {
    useTwoPass,
    crf,
    videoKbps,
    codec,
    container,
    presetSpeed,
    threads: resolveThreadCount(),
    height,
    targetFps,
    forceCfr,
    audioAction,
    audioKbps,
    trim,
    effectiveDurationSec,
    outputFileName,
    estimatedSizeBytes,
    targetSizeBytes,
    alreadyFitsTarget: targetSizeBytes != null && meta.sizeBytes <= targetSizeBytes,
    possible,
    impossibleReason,
  };
}
