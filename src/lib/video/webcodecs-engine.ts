"use client";

import {
  ALL_FORMATS,
  BlobSource,
  BufferTarget,
  Conversion,
  ConversionCanceledError,
  Input,
  Mp4OutputFormat,
  MP4,
  Output,
  Quality,
} from "mediabunny";
import { DEFAULT_AUDIO_KBPS, MIN_VIDEO_KBPS, estimateVideoKbpsForCrf } from "./bitrate";
import { CancelledError, type EncodeOutput, type ProgressUpdate } from "./engine";
import { createEtaTracker } from "./log-parser";
import { resolvePlan, type ResolvedPlan } from "./plan";
import type { CompressionSettings, VideoMeta } from "./types";

/**
 * Drives the browser's native, hardware-accelerated WebCodecs encoders via
 * mediabunny, as a faster alternative to the ffmpeg.wasm software path in
 * engine.ts. Same reasoning applies here: mediabunny does its own demuxing,
 * decoding, encoding and muxing off the main thread's synchronous work, so
 * this class is bookkeeping — building the conversion options and mapping
 * progress/verification onto the same shapes the ffmpeg engine produces.
 *
 * v1 only handles the H.264/MP4 case (see webcodecs-support.ts). Anything it
 * can't do — an unsupported source codec, no hardware encoder on this
 * device, a track mediabunny discards — throws, and the caller falls back to
 * CompressorEngine for that file.
 */

const DRIFT_TOLERANCE_MS = 100;

interface OutputDurations {
  videoSec: number;
  audioSec: number | null;
}

function computeDriftMs(durations: OutputDurations): number {
  if (durations.audioSec == null) return 0;
  return Math.abs(durations.videoSec - durations.audioSec) * 1000;
}

/** Bitrate implied by a CRF-style quality tier, for codecs (like the ones
 * here) that only take a bitrate. Reuses the same estimate the ffmpeg path
 * shows as a live size preview — approximate by design, not exact. */
function targetVideoKbps(plan: ResolvedPlan, meta: VideoMeta): number {
  if (plan.videoKbps != null) return plan.videoKbps;
  if (plan.crf != null) {
    const height = plan.height > 0 ? plan.height : meta.height;
    const width = plan.height > 0 ? Math.round((meta.width * plan.height) / meta.height) : meta.width;
    const fps = plan.targetFps ?? meta.fps;
    return Math.max(MIN_VIDEO_KBPS, Math.round(estimateVideoKbpsForCrf(plan.crf, width, height, fps)));
  }
  // resolvePlan guarantees one of the two when plan.possible is true.
  throw new Error("Plan specifies neither a bitrate nor a quality level.");
}

async function probeOutputDurations(buffer: ArrayBuffer): Promise<OutputDurations> {
  const input = new Input({ formats: [MP4], source: new BlobSource(new Blob([buffer], { type: "video/mp4" })) });
  try {
    const [videoTrack, audioTrack] = await Promise.all([
      input.getPrimaryVideoTrack(),
      input.getPrimaryAudioTrack(),
    ]);
    const videoSec = videoTrack ? await input.computeDuration([videoTrack]) : 0;
    const audioSec = audioTrack ? await input.computeDuration([audioTrack]) : null;
    return { videoSec, audioSec };
  } finally {
    input.dispose();
  }
}

export class WebCodecsEngine {
  #cancelled = false;
  #conversion: Conversion | null = null;
  #eta = createEtaTracker();
  #onProgress: ((update: ProgressUpdate) => void) | null = null;

  #emit(update: ProgressUpdate) {
    this.#onProgress?.(update);
  }

  #assertNotCancelled() {
    if (this.#cancelled) throw new CancelledError();
  }

  async #runConversion(
    file: File,
    plan: ResolvedPlan,
    meta: VideoMeta,
    forceAudioReencode: boolean,
  ): Promise<ArrayBuffer> {
    const input = new Input({ formats: ALL_FORMATS, source: new BlobSource(file) });
    const output = new Output({ format: new Mp4OutputFormat(), target: new BufferTarget() });

    const videoKbps = targetVideoKbps(plan, meta);
    const audioAction = forceAudioReencode && plan.audioAction !== "remove" ? "reencode" : plan.audioAction;
    const audioKbps = plan.audioKbps ?? DEFAULT_AUDIO_KBPS;

    const conversion = await Conversion.init({
      input,
      output,
      trim: plan.trim ? { start: plan.trim.startSec, end: plan.trim.endSec } : undefined,
      video: {
        codec: "avc",
        // Variable, not constant: a fixed bitrate wastes bits on easy scenes
        // and starves complex ones, unlike the ffmpeg path's VBV-constrained
        // VBR (-maxrate/-bufsize). Without this, mediabunny's default would
        // quietly make the fast path look worse per byte than ffmpeg.wasm.
        quality: new Quality({ bitrate: videoKbps * 1000, bitrateMode: "variable" }),
        height: plan.height > 0 ? plan.height : undefined,
        frameRate: plan.forceCfr ? (plan.targetFps ?? undefined) : undefined,
      },
      audio:
        audioAction === "remove"
          ? { discard: true }
          : audioAction === "reencode"
            ? {
                codec: "aac",
                quality: new Quality({ bitrate: audioKbps * 1000, bitrateMode: "variable" }),
                forceTranscode: true,
              }
            : {},
      showWarnings: false,
    });

    if (!conversion.isValid) {
      const reasons = conversion.discardedTracks.map((t) => t.reason).join(", ");
      throw new Error(`mediabunny couldn't build a valid conversion (${reasons || "no usable tracks"})`);
    }

    this.#conversion = conversion;
    this.#eta.reset(Date.now());
    conversion.onProgress = (progress) => {
      this.#assertNotCancelled();
      const fraction = Math.max(0, Math.min(0.95, progress * 0.95));
      this.#emit({
        phase: "encoding",
        fraction,
        etaSec: this.#eta.update(fraction, Date.now()),
        message: "Compressing…",
      });
    };

    this.#assertNotCancelled();
    try {
      await conversion.execute();
    } catch (error) {
      if (error instanceof ConversionCanceledError) throw new CancelledError();
      throw error;
    } finally {
      // Decoders/encoders opened by this Input are a scarce, per-tab browser
      // resource. Without disposing it here, a second sequential job in the
      // same batch can stall for minutes waiting for a WebCodecs slot the
      // first job never released.
      this.#conversion = null;
      input.dispose();
    }

    if (!output.target.buffer) throw new Error("mediabunny produced no output buffer.");
    return output.target.buffer;
  }

  async compress(
    file: File,
    meta: VideoMeta,
    settings: CompressionSettings,
    onProgress?: (update: ProgressUpdate) => void,
  ): Promise<EncodeOutput> {
    this.#cancelled = false;
    this.#onProgress = onProgress ?? null;

    const plan = resolvePlan(meta, settings);
    if (!plan.possible) {
      throw new Error(plan.impossibleReason ?? "These settings can't produce a usable video.");
    }
    if (plan.container !== "mp4") {
      // Eligibility (webcodecs-support.ts) only allows h264, which always
      // resolves to mp4 — this is a defensive check, not a normal path.
      throw new Error("The WebCodecs path only supports MP4 output.");
    }

    this.#assertNotCancelled();
    let buffer = await this.#runConversion(file, plan, meta, false);
    this.#assertNotCancelled();

    this.#emit({ phase: "verifying", fraction: 0.95, etaSec: null, message: "Checking audio and video line up…" });
    let durations = await probeOutputDurations(buffer);
    let driftMs = computeDriftMs(durations);
    let retried = false;

    console.log(
      `[sync] ${file.name}: video=${durations.videoSec.toFixed(3)}s ` +
        `audio=${durations.audioSec?.toFixed(3) ?? "none"}s drift=${driftMs.toFixed(0)}ms`,
    );

    if (driftMs > DRIFT_TOLERANCE_MS) {
      console.warn(
        `[sync] drift of ${driftMs.toFixed(0)}ms exceeds ${DRIFT_TOLERANCE_MS}ms — retrying with CFR forced`,
      );
      this.#emit({ phase: "retrying", fraction: 0, etaSec: null, message: "Fixing audio sync…" });

      const retryPlan = { ...plan, forceCfr: true };
      buffer = await this.#runConversion(file, retryPlan, meta, true);
      durations = await probeOutputDurations(buffer);
      driftMs = computeDriftMs(durations);
      retried = true;
      console.log(
        `[sync] after retry: video=${durations.videoSec.toFixed(3)}s ` +
          `audio=${durations.audioSec?.toFixed(3) ?? "none"}s drift=${driftMs.toFixed(0)}ms`,
      );
    }

    const bytes = new Uint8Array(buffer);

    if (plan.isContentPreserving && bytes.byteLength >= file.size) {
      console.warn(
        `[size] ${file.name}: output ${bytes.byteLength}B >= source ${file.size}B — returning the original untouched`,
      );
      return {
        data: new Uint8Array(await file.arrayBuffer()),
        fileName: file.name,
        mimeType: file.type || "video/mp4",
        inDurationSec: plan.effectiveDurationSec,
        outDurationSec: durations.videoSec,
        outAudioDurationSec: durations.audioSec,
        driftMs: 0,
        retried,
        keptOriginal: true,
        driftUnresolved: false,
      };
    }

    return {
      data: bytes,
      fileName: plan.outputFileName,
      mimeType: "video/mp4",
      inDurationSec: plan.effectiveDurationSec,
      outDurationSec: durations.videoSec,
      outAudioDurationSec: durations.audioSec,
      driftMs,
      retried,
      keptOriginal: false,
      driftUnresolved: driftMs > DRIFT_TOLERANCE_MS,
    };
  }

  cancel() {
    this.#cancelled = true;
    void this.#conversion?.cancel();
    this.#conversion = null;
  }

  destroy() {
    this.cancel();
    this.#onProgress = null;
  }
}
