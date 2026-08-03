"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { CancelledError, CompressorEngine } from "@/lib/video/engine";
import { measureDurationFromUrl } from "@/lib/video/measure-duration";
import { capturePosterFromUrl } from "@/lib/video/thumbnail";
import type {
  CompressionSettings,
  EncodeProgress,
  EncodeResult,
  VideoMeta,
} from "@/lib/video/types";

export type JobStatus =
  | "probing"
  | "ready"
  | "queued"
  | "running"
  | "done"
  | "error"
  | "cancelled";

export interface Job {
  id: string;
  file: File;
  meta: VideoMeta | null;
  status: JobStatus;
  progress: EncodeProgress;
  result: EncodeResult | null;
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

  const trackUrl = useCallback((url: string) => {
    objectUrlsRef.current.add(url);
    return url;
  }, []);

  useEffect(() => {
    const urls = objectUrlsRef.current;
    return () => {
      engineRef.current?.destroy();
      engineRef.current = null;
      urls.forEach((url) => URL.revokeObjectURL(url));
      urls.clear();
    };
  }, []);

  const updateJob = useCallback((id: string, patch: Partial<Job>) => {
    setJobs((current) => current.map((job) => (job.id === id ? { ...job, ...patch } : job)));
  }, []);

  const addFiles = useCallback(
    async (files: File[]) => {
      const videoFiles = files.filter(
        (file) =>
          file.type.startsWith("video/") ||
          /\.(mp4|mov|m4v|webm|mkv|avi|3gp|ts)$/i.test(file.name),
      );
      if (videoFiles.length === 0) return;

      const newJobs: Job[] = videoFiles.map((file) => ({
        id: newId(),
        file,
        meta: null,
        status: "probing",
        progress: { phase: "probing", fraction: 0, etaSec: null },
        result: null,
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
    [getEngine, trackUrl, updateJob],
  );

  /**
   * Compresses every ready job, or just the ones named in `onlyJobIds` —
   * "squeeze it further" re-runs a single video and must not disturb results
   * already produced for the rest of the batch.
   */
  const compressAll = useCallback(
    async (settings: CompressionSettings, onlyJobIds?: string[]) => {
      const targets = jobs.filter(
        (job) =>
          job.meta !== null &&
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
        if (!job.meta) continue;

        updateJob(job.id, { status: "running" });
        try {
          const output = await getEngine().compress(job.file, job.meta, settings, (update) => {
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
    [jobs, getEngine, trackUrl, updateJob],
  );

  const cancel = useCallback(() => {
    cancelledRef.current = true;
    engineRef.current?.cancel();
    // The engine's core worker is gone; the next run builds a fresh one.
    engineRef.current = null;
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
