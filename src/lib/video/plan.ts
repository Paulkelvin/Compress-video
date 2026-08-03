import {
  ASSUMED_FPS,
  DEFAULT_AUDIO_KBPS,
  MIN_VIDEO_KBPS,
  REDUCED_AUDIO_KBPS,
  calcTargetBitrateKbps,
  estimateSizeBytes,
  estimateVideoKbpsForCrf,
  sourceTotalKbps,
} from "./bitrate";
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
  /** The source already meets the requested size — nothing to do. */
  alreadyFitsTarget: boolean;
  /**
   * True when the output would carry the same content as the input: same
   * span, same resolution, same frame rate, same audio. Only then is falling
   * back to the original file a valid substitute for the encode — if the user
   * asked for a trim or a resize, handing back the untouched original would
   * silently discard what they asked for.
   */
  isContentPreserving: boolean;
  /** Our best guess at whether this can produce a meaningfully smaller file. */
  canReduce: boolean;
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
  auto: 0,
  original: 0,
  "1080p": 1080,
  "720p": 720,
  "480p": 480,
};

/** Largest to smallest — auto picks the first that has enough bits to spare. */
const RESOLUTION_LADDER = [1080, 720, 480, 360];

/**
 * Bits per pixel below which H.264 starts to visibly fall apart: blocking in
 * flat areas, smeared motion. Above it, more pixels are worth having.
 */
const ACCEPTABLE_BPP = 0.07;

/**
 * Picks the resolution to encode at for a given video bitrate.
 *
 * Shrinking the picture when the bitrate is tight is not a compromise, it is
 * the correct call twice over: 720p at 1.8 Mbps genuinely looks better than
 * 1080p at 1.8 Mbps, because the same bits are spread over 44% as many pixels.
 * And half the pixels is roughly half the encoding work, which is where most
 * of the wait goes.
 */
export function chooseAutoHeight(
  videoKbps: number,
  sourceWidth: number,
  sourceHeight: number,
  fps: number,
): number {
  if (videoKbps <= 0 || sourceHeight <= 0 || sourceWidth <= 0) return 0;
  const effectiveFps = fps > 0 ? fps : ASSUMED_FPS;
  const aspect = sourceWidth / sourceHeight;

  for (const height of RESOLUTION_LADDER) {
    // Never upscale, and never bother re-scaling to something near the source.
    if (height >= sourceHeight) continue;
    const pixels = height * height * aspect;
    if ((videoKbps * 1000) / (pixels * effectiveFps) >= ACCEPTABLE_BPP) return height;
  }

  const sourcePixels = sourceWidth * sourceHeight;
  const sourceBpp = (videoKbps * 1000) / (sourcePixels * effectiveFps);
  // Source resolution is fine on its own terms, or the target is so tight that
  // even the smallest rung is starved — in which case shrink as far as we go.
  if (sourceBpp >= ACCEPTABLE_BPP) return 0;
  const smallest = RESOLUTION_LADDER[RESOLUTION_LADDER.length - 1];
  return smallest < sourceHeight ? smallest : 0;
}

/** Single-pass rate control overshoots more than two-pass, so it aims lower. */
const FAST_SAFETY_MARGIN = 0.1;

/** Below this much predicted saving, compressing isn't worth the wait. */
const WORTHWHILE_REDUCTION = 0.97;

function resolveHeight(requested: CompressionSettings["resolution"], sourceHeight: number): number {
  const target = RESOLUTION_HEIGHT_MAP[requested];
  // Never upscale: if the source is already smaller than the target, keep it.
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

  /**
   * Converting to CFR without naming a rate lets ffmpeg fall back to
   * `r_frame_rate`, which for Matroska/WebM is the millisecond *timebase* —
   * 1000/1. The result is a genuine 1000fps output: still in sync, but with
   * thirty times the frames it needs, which wrecks any attempt to hit a size.
   * So whenever we normalise timestamps we also state the rate we want.
   */
  const targetFps =
    settings.fps !== "original"
      ? settings.fps
      : forceCfr
        ? meta.fps > 0
          ? Math.round(meta.fps)
          : ASSUMED_FPS
        : null;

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

  /**
   * Solving purely for a target size will happily pick a *higher* bitrate than
   * the source when the file is already small. Nobody wants a compressor that
   * makes files bigger, so the source's own bitrate is the ceiling.
   */
  const sourceKbps = sourceTotalKbps(meta.sizeBytes, meta.durationSec);
  const capToSource = (kbps: number): number => {
    if (sourceKbps <= 0) return kbps;
    const sourceVideoKbps = Math.max(sourceKbps - audioKbpsForSizing, MIN_VIDEO_KBPS);
    return Math.min(kbps, Math.floor(sourceVideoKbps));
  };

  const targetSizeBytes = settings.mode === "targetSize" ? settings.targetSizeBytes : null;

  if (settings.mode === "quality") {
    crf = settings.advancedEnabled ? settings.advanced.crf : QUALITY_CRF_MAP[settings.quality];
  } else if (effectiveDurationSec <= 0) {
    // Solving for a bitrate means dividing by the duration; without one we
    // cannot aim at a size at all, though a quality-based encode still works.
    possible = false;
    impossibleReason = UNKNOWN_DURATION_REASON;
  } else if (!targetSizeBytes || targetSizeBytes <= 0) {
    possible = false;
    impossibleReason = "Enter the size you need and we'll aim just under it.";
  } else {
    // A single pass leaves the encoder guessing where to spend bits, so it
    // lands less precisely on the target; the wider margin buys that back.
    // Two passes cost roughly double the time for a few percent of accuracy.
    const bitratePlan = calcTargetBitrateKbps(
      targetSizeBytes / (1024 * 1024),
      effectiveDurationSec,
      audioKbpsForSizing,
      settings.speed === "fast" ? FAST_SAFETY_MARGIN : undefined,
    );
    videoKbps = capToSource(Math.max(bitratePlan.videoKbps, 0));
    useTwoPass = settings.speed === "quality";
    possible = bitratePlan.possible;
    if (!possible) {
      impossibleReason =
        "That size is too small for a video this long. Trimming it shorter, or dropping the picture size, will get you there.";
    }
  }

  const height =
    settings.resolution === "auto"
      ? videoKbps != null
        ? chooseAutoHeight(videoKbps, meta.width, meta.height, targetFps ?? meta.fps)
        : 0
      : resolveHeight(settings.resolution, meta.height);

  const estimatedSizeBytes =
    crf != null
      ? estimateSizeBytes(
          estimateVideoKbpsForCrf(
            crf,
            height > 0
              ? Math.round((height * (meta.width || 16)) / (meta.height || 9))
              : meta.width || 1280,
            height > 0 ? height : meta.height || 720,
            targetFps ?? meta.fps,
          ),
          audioKbpsForSizing,
          effectiveDurationSec,
        )
      : estimateSizeBytes(videoKbps ?? 0, audioKbpsForSizing, effectiveDurationSec);

  // Keyed off what the user asked for, not off the derived plan: normalising a
  // variable frame rate is our own doing, and the original file is still the
  // same video. Only a requested trim, resize, rate change or audio change
  // makes the original an unacceptable substitute for the encode.
  const isContentPreserving =
    trim === null &&
    height === 0 &&
    settings.fps === "original" &&
    settings.audioMode === "keep";

  // Gated on isContentPreserving for the same reason the never-larger check is:
  // if a trim, resize, rate change or audio change was asked for, the original
  // is not a substitute for it just because it happens to already be small.
  const alreadyFitsTarget =
    isContentPreserving && targetSizeBytes != null && meta.sizeBytes <= targetSizeBytes;

  // Only claim a reduction is impossible when the output would be the same
  // content — a trim or a downscale shrinks a file regardless of what the
  // bitrate maths predicts.
  const canReduce =
    !isContentPreserving ||
    meta.sizeBytes <= 0 ||
    estimatedSizeBytes < meta.sizeBytes * WORTHWHILE_REDUCTION;

  const baseName = meta.fileName.replace(/\.[^./]+$/, "") || "video";
  const outputFileName = `${baseName}-smaller.${container}`;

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
    alreadyFitsTarget,
    isContentPreserving,
    canReduce,
    possible,
    impossibleReason,
  };
}

/**
 * A sensible starting target for a freshly added file: about half its size,
 * rounded to something a person would actually type. "470 KB" invites editing
 * in a way "469.3 KB" does not.
 */
export function defaultTargetSizeBytes(sourceBytes: number): number {
  const KB = 1024;
  const MB = 1024 * KB;
  if (sourceBytes <= 0) return 10 * MB;

  const half = Math.max(sourceBytes / 2, 64 * KB);
  if (half < MB) return Math.round(half / (10 * KB)) * 10 * KB;
  if (half < 20 * MB) return Math.round(half / (0.5 * MB)) * 0.5 * MB;
  return Math.round(half / MB) * MB;
}
