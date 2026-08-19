"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ImageEngine } from "@/lib/image/engine";
import type { ImageMeta, ImageResult, ImageSettings } from "@/lib/image/types";
import { CancelledError, CompressorEngine, type EncodeOutput, type ProgressUpdate } from "@/lib/video/engine";
import { measureDurationFromUrl } from "@/lib/video/measure-duration";
import { capturePosterFromUrl } from "@/lib/video/thumbnail";
import type {
  CompressionSettings,
  EncodeProgress,
  EncodeResult,
  VideoMeta,
} from "@/lib/video/types";
import { WebCodecsEngine } from "@/lib/video/webcodecs-engine";
import { canUseWebCodecsPath, isWebCodecsAvailable } from "@/lib/video/webcodecs-support";

export type JobStatus =
  | "probing"
  | "ready"
  | "queued"
  | "running"
  | "done"
  | "error"
  | "cancelled";

/** Which pipeline a file goes down. Routed by type, not by extension. */
export type MediaKind = "video" | "image";

export interface Job {
  id: string;
  kind: MediaKind;
  file: File;
  meta: VideoMeta | null;
  imageMeta: ImageMeta | null;
  status: JobStatus;
  progress: EncodeProgress;
  result: EncodeResult | null;
  imageResult: ImageResult | null;
  error: string | null;
  originalUrl: string;
  resultUrl: string | null;
  /** First-frame poster, so players don't show as black rectangles. */
  posterUrl: string | null;
}

const IDLE_PROGRESS: EncodeProgress = { phase: "idle", fraction: 0, etaSec: null };

function newId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

export function useCompressor() {
  const [jobs, setJobs] = useState<Job[]>([]);
  const [isRunning, setIsRunning] = useState(false);

  const engineRef = useRef<CompressorEngine | null>(null);
  const webCodecsEngineRef = useRef<WebCodecsEngine | null>(null);
  const imageEngineRef = useRef<ImageEngine | null>(null);
  // Object URLs are revoked on unmount; a ref keeps the cleanup effect from
  // re-running (and revoking live URLs) every time the job list changes.
  const objectUrlsRef = useRef(new Set<string>());
  const cancelledRef = useRef(false);

  const getEngine = useCallback((): CompressorEngine => {
    if (!engineRef.current) {
      // Opt-in raw ffmpeg logging: localStorage.setItem("debug", "ffmpeg").
      const verbose = window.localStorage?.getItem("debug") === "ffmpeg";
      engineRef.current = new CompressorEngine({ verbose });
    }
    return engineRef.current;
  }, []);

  const getImageEngine = useCallback((): ImageEngine => {
    imageEngineRef.current ??= new ImageEngine();
    return imageEngineRef.current;
  }, []);

  const getWebCodecsEngine = useCallback((): WebCodecsEngine => {
    webCodecsEngineRef.current ??= new WebCodecsEngine();
    return webCodecsEngineRef.current;
  }, []);

  /**
   * Hardware-accelerated fast path, when eligible (see webcodecs-support.ts).
   * Anything mediabunny can't do for this specific file at runtime —
   * unsupported source codec, no hardware encoder on this device — is caught
   * here and falls back to the ffmpeg.wasm path, same as if WebCodecs had
   * never been eligible for it.
   */
  const compressVideo = useCallback(
    async (
      file: File,
      meta: VideoMeta,
      settings: CompressionSettings,
      onProgress: (update: ProgressUpdate) => void,
    ): Promise<EncodeOutput> => {
      if (isWebCodecsAvailable() && canUseWebCodecsPath(settings)) {
        try {
          return await getWebCodecsEngine().compress(file, meta, settings, onProgress);
        } catch (error) {
          if (error instanceof CancelledError) throw error;
          console.warn(`[webcodecs] falling back to ffmpeg.wasm for ${file.name}:`, error);
        }
      }
      return getEngine().compress(file, meta, settings, onProgress);
    },
    [getEngine, getWebCodecsEngine],
  );

  const trackUrl = useCallback((url: string) => {
    objectUrlsRef.current.add(url);
    return url;
  }, []);

  useEffect(() => {
    const urls = objectUrlsRef.current;
    return () => {
      engineRef.current?.destroy();
      engineRef.current = null;
      webCodecsEngineRef.current?.destroy();
      webCodecsEngineRef.current = null;
      imageEngineRef.current?.destroy();
      imageEngineRef.current = null;
      urls.forEach((url) => URL.revokeObjectURL(url));
      urls.clear();
    };
  }, []);

  const updateJob = useCallback((id: string, patch: Partial<Job>) => {
    setJobs((current) => current.map((job) => (job.id === id ? { ...job, ...patch } : job)));
  }, []);

  const addFiles = useCallback(
    async (files: File[]) => {
      const accepted = files.flatMap<{ file: File; kind: MediaKind }>((file) => {
        if (file.type.startsWith("video/") || /\.(mp4|mov|m4v|webm|mkv|avi|3gp|ts)$/i.test(file.name)) {
          return [{ file, kind: "video" }];
        }
        if (file.type.startsWith("image/") || /\.(jpe?g|png|webp|avif|gif|bmp|heic|heif)$/i.test(file.name)) {
          return [{ file, kind: "image" }];
        }
        return [];
      });
      if (accepted.length === 0) return;

      const newJobs: Job[] = accepted.map(({ file, kind }) => ({
        id: newId(),
        kind,
        file,
        meta: null,
        imageMeta: null,
        status: "probing",
        progress: { phase: "probing", fraction: 0, etaSec: null },
        result: null,
        imageResult: null,
        error: null,
        originalUrl: trackUrl(URL.createObjectURL(file)),
        resultUrl: null,
        posterUrl: null,
      }));

      setJobs((current) => [...current, ...newJobs]);

      // Sequential: the files share one ffmpeg core, so parallel probes would
      // collide inside it.
      for (const job of newJobs) {
        try {
          if (job.kind === "image") {
            const imageMeta = await getImageEngine().probe(job.file);
            updateJob(job.id, { imageMeta, status: "ready", progress: IDLE_PROGRESS });
            continue;
          }

          const meta = await getEngine().probe(job.file);
          if (!meta.durationIsReliable) {
            // The container carried no duration — ask the browser's demuxer
            // rather than decoding the whole file in wasm, which would take
            // minutes on a large video.
            meta.durationSec = await measureDurationFromUrl(job.originalUrl);
            console.log(
              `[probe] ${job.file.name}: no duration in container, measured ${meta.durationSec.toFixed(3)}s`,
            );
          }
          updateJob(job.id, { meta, status: "ready", progress: IDLE_PROGRESS });

          // Best-effort and non-blocking: a missing poster is cosmetic.
          void capturePosterFromUrl(job.originalUrl).then((posterUrl) => {
            if (posterUrl) updateJob(job.id, { posterUrl });
          });
        } catch (error) {
          updateJob(job.id, {
            status: "error",
            error:
              error instanceof Error
                ? error.message
                : "We couldn't read this file. It may not be a video we understand.",
            progress: IDLE_PROGRESS,
          });
        }
      }
    },
    [getEngine, getImageEngine, trackUrl, updateJob],
  );

  /**
   * Compresses every ready job, or just the ones named in `onlyJobIds` —
   * "squeeze it further" re-runs a single video and must not disturb results
   * already produced for the rest of the batch.
   */
  const compressAll = useCallback(
    async (
      settings: CompressionSettings,
      imageSettings: ImageSettings,
      onlyJobIds?: string[],
    ) => {
      const targets = jobs.filter(
        (job) =>
          (job.meta !== null || job.imageMeta !== null) &&
          job.status !== "running" &&
          (onlyJobIds === undefined || onlyJobIds.includes(job.id)),
      );
      if (targets.length === 0) return;

      // Object URLs for results we are about to replace are no longer
      // reachable; release them now rather than holding every attempt's output
      // until the page unloads.
      for (const job of targets) {
        if (job.resultUrl) {
          URL.revokeObjectURL(job.resultUrl);
          objectUrlsRef.current.delete(job.resultUrl);
        }
      }

      cancelledRef.current = false;
      setIsRunning(true);
      setJobs((current) =>
        current.map((job) =>
          targets.some((target) => target.id === job.id)
            ? {
                ...job,
                status: "queued",
                error: null,
                result: null,
                imageResult: null,
                resultUrl: null,
                progress: IDLE_PROGRESS,
              }
            : job,
        ),
      );

      // Strictly sequential: two encodes at once will exhaust wasm memory and
      // take the tab down with them.
      for (const job of targets) {
        if (cancelledRef.current) break;

        updateJob(job.id, { status: "running" });
        try {
          if (job.kind === "image") {
            if (!job.imageMeta) continue;
            const output = await getImageEngine().compress(job.file, job.imageMeta, imageSettings);
            const blob = new Blob([output.data as BlobPart], { type: output.mimeType });
            const imageResult: ImageResult = {
              blob,
              fileName: output.fileName,
              mimeType: output.mimeType,
              sizeBytes: blob.size,
              width: output.width,
              height: output.height,
              format: output.format,
              keptOriginal: output.keptOriginal,
              iccDropped: output.iccDropped,
              attempts: output.attempts,
              encodeMs: output.encodeMs,
            };
            updateJob(job.id, {
              status: "done",
              imageResult,
              resultUrl: trackUrl(URL.createObjectURL(blob)),
              progress: { phase: "done", fraction: 1, etaSec: 0 },
            });
            continue;
          }

          if (!job.meta) continue;
          const output = await compressVideo(job.file, job.meta, settings, (update) => {
            updateJob(job.id, {
              progress: {
                phase: update.phase,
                fraction: update.fraction,
                etaSec: update.etaSec,
                message: update.message,
              },
            });
          });

          const blob = new Blob([output.data as BlobPart], { type: output.mimeType });
          const result: EncodeResult = {
            blob,
            fileName: output.fileName,
            mimeType: output.mimeType,
            sizeBytes: blob.size,
            inDurationSec: output.inDurationSec,
            outDurationSec: output.outDurationSec,
            driftMs: output.driftMs,
            retried: output.retried,
            keptOriginal: output.keptOriginal,
            driftUnresolved: output.driftUnresolved,
          };
          updateJob(job.id, {
            status: "done",
            result,
            resultUrl: trackUrl(URL.createObjectURL(blob)),
            progress: { phase: "done", fraction: 1, etaSec: 0 },
          });
        } catch (error) {
          if (error instanceof CancelledError || cancelledRef.current) {
            updateJob(job.id, { status: "cancelled", progress: IDLE_PROGRESS });
            break;
          }
          updateJob(job.id, {
            status: "error",
            error: error instanceof Error ? error.message : "Compression failed.",
            progress: IDLE_PROGRESS,
          });
        }
      }

      // Anything still queued was never reached because we stopped early.
      setJobs((current) =>
        current.map((job) => (job.status === "queued" ? { ...job, status: "ready" } : job)),
      );
      setIsRunning(false);
    },
    [jobs, compressVideo, getImageEngine, trackUrl, updateJob],
  );

  const cancel = useCallback(() => {
    cancelledRef.current = true;
    engineRef.current?.cancel();
    webCodecsEngineRef.current?.cancel();
    imageEngineRef.current?.cancel();
    imageEngineRef.current = null;
    // The engine's core worker is gone; the next run builds a fresh one.
    engineRef.current = null;
    webCodecsEngineRef.current = null;
    setJobs((current) =>
      current.map((job) =>
        job.status === "running" || job.status === "queued"
          ? { ...job, status: "cancelled", progress: IDLE_PROGRESS }
          : job,
      ),
    );
    setIsRunning(false);
  }, []);

  const removeJob = useCallback((id: string) => {
    setJobs((current) => current.filter((job) => job.id !== id));
  }, []);

  const clearAll = useCallback(() => {
    setJobs([]);
  }, []);

  return { jobs, isRunning, addFiles, compressAll, cancel, removeJob, clearAll };
}
