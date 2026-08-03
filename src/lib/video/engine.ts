"use client";

import type { FFmpeg as FFmpegClass } from "@ffmpeg/ffmpeg";
import { buildFfprobeArgs, buildSinglePassArgs, buildTwoPassArgs } from "./command-builder";
import { createEtaTracker, parseProgressTimeSec } from "./log-parser";
import { resolvePlan, type ResolvedPlan } from "./plan";
import { describeCodec, isDecodableVideoCodec, parseProbeJson } from "./probe";
import type { EncodePhase, CompressionSettings, VideoMeta } from "./types";

/**
 * Drives ffmpeg.wasm.
 *
 * This orchestration runs on the main thread on purpose. `FFmpeg` already
 * spawns its own dedicated worker for the core, which in turn spawns pthread
 * workers for libx264 — so no decoding or encoding ever touches the main
 * thread and the UI stays responsive, including the progress bar. What is left
 * here is bookkeeping: parsing log lines and awaiting promises.
 *
 * Wrapping all of that in a further worker of our own was tried and reverted;
 * it buys nothing (the heavy work is already off-thread) and only adds a
 * nesting level for the core's own workers to resolve through.
 */

/**
 * Absolute URLs, deliberately. FFmpeg.load() resolves `classWorkerURL` with
 * `new URL(url, import.meta.url)`, and the published bundle has a build-time
 * `file:///…` baked in as that base — a root-relative path resolves against it
 * to `file:///ffmpeg/…` and the Worker constructor rejects it as cross-origin.
 * A fully-qualified URL makes the base irrelevant.
 */
function coreUrl(fileName: string): string {
  return new URL(`/ffmpeg/${fileName}`, window.location.origin).href;
}

type FFmpegModule = { FFmpeg: new () => FFmpegClass };

/**
 * Loads the FFmpeg class from our own pre-built ESM bundle at runtime.
 * `new Function` keeps the bundler from rewriting this into a static import
 * and pulling in the package's UMD build instead — see build-workers.mjs for
 * why that build cannot work here.
 */
const importAtRuntime = new Function("url", "return import(url)") as (
  url: string,
) => Promise<FFmpegModule>;

let ffmpegModulePromise: Promise<FFmpegModule> | null = null;

function loadFFmpegModule(): Promise<FFmpegModule> {
  ffmpegModulePromise ??= importAtRuntime(coreUrl("ffmpeg-esm.js"));
  return ffmpegModulePromise;
}

/** Output and input duration may legitimately differ by a frame or two; beyond
 * this the audio is genuinely sliding against the picture. */
const DRIFT_TOLERANCE_MS = 100;

export interface ProgressUpdate {
  phase: EncodePhase;
  fraction: number;
  etaSec: number | null;
  message?: string;
}

export interface EncodeOutput {
  data: Uint8Array;
  fileName: string;
  mimeType: string;
  inDurationSec: number;
  outDurationSec: number;
  outAudioDurationSec: number | null;
  driftMs: number;
  retried: boolean;
  /** True when the encode came out bigger and the original was returned. */
  keptOriginal: boolean;
  /** Drift still outside tolerance after the retry — the user is told. */
  driftUnresolved: boolean;
}

export class CancelledError extends Error {
  constructor() {
    super("Cancelled");
    this.name = "CancelledError";
  }
}

interface StreamDurations {
  videoSec: number;
  audioSec: number | null;
}

function computeDriftMs(durations: StreamDurations): number {
  if (durations.audioSec == null) return 0;
  return Math.abs(durations.videoSec - durations.audioSec) * 1000;
}

function sanitizeName(name: string): string {
  // ffmpeg's MEMFS copes with most names, but spaces and quotes in argv have
  // burned enough people that it isn't worth the risk.
  const cleaned = name.replace(/[^A-Za-z0-9._-]/g, "_");
  return cleaned || "input";
}

export class CompressorEngine {
  #ffmpeg: FFmpegClass | null = null;
  #cancelled = false;
  #verbose = false;

  // Progress state for the currently running ffmpeg call. The log callback is
  // registered once per instance, so this lives on the object rather than
  // being closed over per call.
  #phase: EncodePhase = "idle";
  #targetDurationSec = 0;
  #baseFraction = 0;
  #spanFraction = 1;
  #onProgress: ((update: ProgressUpdate) => void) | null = null;
  #eta = createEtaTracker();

  constructor({ verbose = false }: { verbose?: boolean } = {}) {
    this.#verbose = verbose;
  }

  #emit(update: ProgressUpdate) {
    this.#onProgress?.(update);
  }

  #beginPhase(
    phase: EncodePhase,
    targetDurationSec: number,
    base: number,
    span: number,
    message?: string,
  ) {
    this.#phase = phase;
    this.#targetDurationSec = targetDurationSec;
    this.#baseFraction = base;
    this.#spanFraction = span;
    this.#emit({ phase, fraction: base, etaSec: null, message });
  }

  #handleLogLine(line: string) {
    if (this.#verbose) console.log(`[ffmpeg] ${line}`);
    if (this.#targetDurationSec <= 0) return;

    const timeSec = parseProgressTimeSec(line);
    if (timeSec == null) return;

    const phaseFraction = Math.max(0, Math.min(1, timeSec / this.#targetDurationSec));
    const overall = Math.max(
      0,
      Math.min(1, this.#baseFraction + phaseFraction * this.#spanFraction),
    );
    this.#emit({
      phase: this.#phase,
      fraction: overall,
      etaSec: this.#eta.update(overall, Date.now()),
    });
  }

  async #getFFmpeg(): Promise<FFmpegClass> {
    if (this.#ffmpeg) return this.#ffmpeg;

    this.#emit({
      phase: "loading-core",
      fraction: 0,
      etaSec: null,
      message: "Getting the compressor ready…",
    });

    const { FFmpeg } = await loadFFmpegModule();
    const instance = new FFmpeg();
    instance.on("log", ({ message }) => this.#handleLogLine(message));

    await instance.load({
      // All four are same-origin: under COEP require-corp, cross-origin CDN
      // fetches for these would be blocked outright. The ESM core, not the UMD
      // one — the class worker is a module worker, where `importScripts` (the
      // only way to load the UMD build) does not exist.
      coreURL: coreUrl("ffmpeg-core.js"),
      wasmURL: coreUrl("ffmpeg-core.wasm"),
      workerURL: coreUrl("ffmpeg-core.worker.js"),
      classWorkerURL: coreUrl("ffmpeg-class-worker.js"),
    });

    this.#ffmpeg = instance;
    return instance;
  }

  #assertNotCancelled() {
    if (this.#cancelled) throw new CancelledError();
  }

  async #probeToJson(instance: FFmpegClass, fileName: string): Promise<string> {
    const outName = `${fileName}.probe.json`;
    await instance.ffprobe(buildFfprobeArgs(fileName, outName));
    const data = await instance.readFile(outName, "utf8");
    await instance.deleteFile(outName).catch(() => {});
    return typeof data === "string" ? data : new TextDecoder().decode(data);
  }

  /**
   * Reads the video and audio stream durations of an encoded file separately.
   * A mismatch between the two is what audio drift looks like on disk.
   */
  async #readStreamDurations(instance: FFmpegClass, fileName: string): Promise<StreamDurations> {
    const raw = await this.#probeToJson(instance, fileName);
    const parsed = JSON.parse(raw) as {
      streams?: Array<{ codec_type?: string; duration?: string }>;
      format?: { duration?: string };
    };
    const streams = parsed.streams ?? [];
    const video = streams.find((s) => s.codec_type === "video");
    const audio = streams.find((s) => s.codec_type === "audio");
    const formatDuration = Number(parsed.format?.duration) || 0;

    return {
      videoSec: Number(video?.duration) || formatDuration,
      audioSec: audio ? Number(audio.duration) || formatDuration : null,
    };
  }

  async #cleanupPassLogs(instance: FFmpegClass) {
    // libx264 writes ffmpeg2pass-*.log into the working directory; leaving one
    // behind makes a later two-pass run reuse stale statistics.
    const entries = await instance.listDir("/").catch(() => []);
    for (const entry of entries) {
      if (!entry.isDir && entry.name?.startsWith("ffmpeg2pass")) {
        await instance.deleteFile(entry.name).catch(() => {});
      }
    }
  }

  async #runPlan(
    instance: FFmpegClass,
    inputName: string,
    outputName: string,
    plan: ResolvedPlan,
  ): Promise<void> {
    const duration = plan.effectiveDurationSec;

    if (plan.useTwoPass) {
      const { pass1, pass2 } = buildTwoPassArgs(inputName, outputName, plan);
      // Pass 1 is analysis-only and runs faster than pass 2, so it takes the
      // smaller share of the progress bar.
      this.#beginPhase("pass1", duration, 0, 0.4, "Analysing the video…");
      this.#assertNotCancelled();
      await instance.exec(pass1);
      this.#assertNotCancelled();
      this.#beginPhase("pass2", duration, 0.4, 0.55, "Compressing…");
      await instance.exec(pass2);
    } else {
      this.#beginPhase("encoding", duration, 0, 0.95, "Compressing…");
      this.#assertNotCancelled();
      await instance.exec(buildSinglePassArgs(inputName, outputName, plan));
    }
    this.#assertNotCancelled();
  }

  async probe(file: File, onProgress?: (update: ProgressUpdate) => void): Promise<VideoMeta> {
    this.#cancelled = false;
    this.#onProgress = onProgress ?? null;
    this.#targetDurationSec = 0;

    const instance = await this.#getFFmpeg();
    this.#emit({ phase: "probing", fraction: 0, etaSec: null, message: "Reading video details…" });

    const inputName = sanitizeName(file.name);
    await instance.writeFile(inputName, new Uint8Array(await file.arrayBuffer()));
    const raw = await this.#probeToJson(instance, inputName);
    await instance.deleteFile(inputName).catch(() => {});

    const meta = parseProbeJson(raw, file.name, file.size);

    // Fail by name here rather than letting an undecodable stream surface as
    // an opaque encode error several minutes later.
    if (!isDecodableVideoCodec(meta.videoCodec)) {
      throw new Error(
        `This video is in ${describeCodec(meta.videoCodec)}, which we can't read. ` +
          "Re-saving or exporting it as H.264 will work.",
      );
    }

    console.log(
      `[probe] ${file.name}: ${meta.width}x${meta.height} ${meta.fps.toFixed(2)}fps ` +
        `r=${meta.rFrameRate} avg=${meta.avgFrameRate} vfr=${meta.isVFR} ` +
        `audio=${meta.audioStreams.length} track(s)`,
    );
    return meta;
  }

  async compress(
    file: File,
    meta: VideoMeta,
    settings: CompressionSettings,
    onProgress?: (update: ProgressUpdate) => void,
  ): Promise<EncodeOutput> {
    this.#cancelled = false;
    this.#onProgress = onProgress ?? null;
    this.#eta.reset(Date.now());

    const plan = resolvePlan(meta, settings);
    if (!plan.possible) {
      throw new Error(plan.impossibleReason ?? "These settings can't produce a usable video.");
    }

    const instance = await this.#getFFmpeg();
    this.#assertNotCancelled();

    const inputName = sanitizeName(file.name);
    const outputName = `out.${plan.container}`;

    await instance.writeFile(inputName, new Uint8Array(await file.arrayBuffer()));
    this.#assertNotCancelled();

    await this.#cleanupPassLogs(instance);
    await this.#runPlan(instance, inputName, outputName, plan);

    // --- verification -----------------------------------------------------
    this.#beginPhase("verifying", 0, 0.95, 0.05, "Checking audio and video line up…");
    let durations = await this.#readStreamDurations(instance, outputName);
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

      // Force the sync-safe path regardless of what the source looked like:
      // CFR timestamps, and a real audio re-encode so the audio is rebuilt
      // against the normalised video timeline rather than copied with its old
      // timing intact.
      const retryPlan: ResolvedPlan = {
        ...plan,
        forceCfr: true,
        audioAction: plan.audioAction === "remove" ? "remove" : "reencode",
        audioKbps: plan.audioKbps ?? 128,
      };

      this.#eta.reset(Date.now());
      await instance.deleteFile(outputName).catch(() => {});
      await this.#cleanupPassLogs(instance);
      await this.#runPlan(instance, inputName, outputName, retryPlan);

      durations = await this.#readStreamDurations(instance, outputName);
      driftMs = computeDriftMs(durations);
      retried = true;
      console.log(
        `[sync] after retry: video=${durations.videoSec.toFixed(3)}s ` +
          `audio=${durations.audioSec?.toFixed(3) ?? "none"}s drift=${driftMs.toFixed(0)}ms`,
      );
    }

    const data = await instance.readFile(outputName);
    const bytes = typeof data === "string" ? new TextEncoder().encode(data) : data;

    await instance.deleteFile(inputName).catch(() => {});
    await instance.deleteFile(outputName).catch(() => {});
    await this.#cleanupPassLogs(instance);

    // --- never hand back something bigger than we were given ---------------
    // Re-encoding an already-efficient file can grow it, and a "compressor"
    // that returns a larger file has simply failed. This is the last word on
    // it, after the encode, not a guess made beforehand.
    //
    // Only when the output carries the same content, though: if the user asked
    // for a trim or a smaller picture, the original is not a substitute for
    // what they asked for, however small it is.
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
      mimeType: plan.container === "webm" ? "video/webm" : "video/mp4",
      inDurationSec: plan.effectiveDurationSec,
      outDurationSec: durations.videoSec,
      outAudioDurationSec: durations.audioSec,
      driftMs,
      retried,
      keptOriginal: false,
      // The spec is explicit that a file past tolerance must never be handed
      // back as though nothing happened, so if the retry didn't fix it we say
      // so rather than staying quiet.
      driftUnresolved: driftMs > DRIFT_TOLERANCE_MS,
    };
  }

  /** Terminates the core worker outright — the only way to stop a running
   * encode. The next call reloads the core from scratch. */
  cancel() {
    this.#cancelled = true;
    if (this.#ffmpeg) {
      this.#ffmpeg.terminate();
      this.#ffmpeg = null;
    }
  }

  destroy() {
    this.cancel();
    this.#onProgress = null;
  }
}
