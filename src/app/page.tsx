"use client";

import { useCallback, useMemo, useState, useSyncExternalStore } from "react";
import { DropZone } from "@/components/DropZone";
import { JobRow } from "@/components/JobRow";
import { ProgressPanel } from "@/components/ProgressPanel";
import { ResultPanel } from "@/components/ResultPanel";
import { SettingsPanel } from "@/components/SettingsPanel";
import { VideoInfoBar } from "@/components/VideoInfoBar";
import { useCompressor, type Job } from "@/hooks/useCompressor";
import { formatBytes } from "@/lib/format";
import { resolvePlan } from "@/lib/video/plan";
import { getPresetById } from "@/lib/video/presets";
import { saveFile } from "@/lib/video/save-file";
import {
  LARGE_FILE_WARN_BYTES,
  getServerSupportSnapshot,
  getSupportSnapshot,
  subscribeToSupport,
} from "@/lib/video/support";
import type { CompressionSettings } from "@/lib/video/types";

const DEFAULT_SETTINGS: CompressionSettings = {
  mode: "preset",
  presetId: "whatsapp",
  targetSizeMB: null,
  quality: "balanced",
  resolution: "original",
  fps: "original",
  audioMode: "keep",
  trim: null,
  advancedEnabled: false,
  advanced: { crf: 23, codec: "h264", presetSpeed: "veryfast" },
};

/** Phrases the estimate against the current size. Predictions this rough
 * shouldn't claim a saving they can't really tell apart from no change. */
function estimateComparison(estimatedBytes: number, currentBytes: number): string {
  const ratio = currentBytes > 0 ? estimatedBytes / currentBytes : 1;
  if (ratio > 0.95 && ratio < 1.05) return `— about what it is now, ${formatBytes(currentBytes)}`;
  if (ratio <= 0.95) return `— down from ${formatBytes(currentBytes)}`;
  return `— it is ${formatBytes(currentBytes)} now, so this wouldn't help`;
}

/** The size limit the user is actually working against, if they named one. */
function activeTargetSizeMB(settings: CompressionSettings): number | null {
  if (settings.mode === "targetSize") return settings.targetSizeMB;
  if (settings.mode === "preset" && settings.presetId) {
    const preset = getPresetById(settings.presetId);
    if (preset?.kind === "size") return preset.targetSizeMB ?? null;
  }
  return null;
}

export default function Home() {
  const { jobs, isRunning, addFiles, compressAll, cancel, removeJob, clearAll } = useCompressor();
  const [settings, setSettings] = useState<CompressionSettings>(DEFAULT_SETTINGS);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // Browser capabilities can only be read on the client; going through
  // useSyncExternalStore keeps the server render and first client render in
  // agreement instead of flipping state in an effect.
  const support = useSyncExternalStore(
    subscribeToSupport,
    getSupportSnapshot,
    getServerSupportSnapshot,
  );

  const selectedJob: Job | null = useMemo(() => {
    if (jobs.length === 0) return null;
    return jobs.find((job) => job.id === selectedId) ?? jobs[0];
  }, [jobs, selectedId]);

  const plan = useMemo(
    () => (selectedJob?.meta ? resolvePlan(selectedJob.meta, settings) : null),
    [selectedJob, settings],
  );

  const runningJob = jobs.find((job) => job.status === "running" || job.status === "queued");
  const doneJobs = jobs.filter((job) => job.status === "done" && job.result);
  const oversizedJob = jobs.find((job) => job.file.size > LARGE_FILE_WARN_BYTES);
  const targetMB = activeTargetSizeMB(settings);

  const handleCompress = useCallback(() => {
    void compressAll(settings);
  }, [compressAll, settings]);

  /** Re-runs with meaningfully tighter settings than the attempt just finished. */
  const handleCompressMore = useCallback(
    (job: Job) => {
      const achievedMB = job.result ? job.result.sizeBytes / (1024 * 1024) : null;
      const tighter: CompressionSettings =
        achievedMB != null
          ? { ...settings, mode: "targetSize", targetSizeMB: Math.max(1, Math.round(achievedMB * 0.6)) }
          : {
              ...settings,
              mode: "quality",
              quality: settings.quality === "light" ? "balanced" : "maximum",
            };
      setSettings(tighter);
      // Only this video — the rest of the batch keeps the results it has.
      void compressAll(tighter, [job.id]);
    },
    [compressAll, settings],
  );

  const handleDownloadAll = useCallback(async () => {
    for (const job of doneJobs) {
      if (!job.result) continue;
      await saveFile(job.result.blob, job.result.fileName, job.result.mimeType);
    }
  }, [doneJobs]);

  if (support.status === "unsupported") {
    return (
      <main className="mx-auto flex min-h-full w-full max-w-2xl flex-col justify-center px-4 py-16">
        <h1 className="text-2xl font-semibold">{support.title}</h1>
        <p className="mt-3 text-[var(--foreground-muted)]">{support.detail}</p>
      </main>
    );
  }

  return (
    <main className="mx-auto w-full max-w-4xl flex-1 px-4 py-8 sm:py-12">
      <header className="mb-8">
        <h1 className="text-2xl font-semibold sm:text-3xl">Make a video small enough to send</h1>
        <p className="mt-2 text-[var(--foreground-muted)]">
          It all happens on your device. Nothing is uploaded, there&apos;s no sign-up, and no
          watermark on what comes out.
        </p>
      </header>

      {jobs.length === 0 ? (
        <DropZone onFiles={(files) => void addFiles(files)} />
      ) : (
        <div className="space-y-6">
          <section aria-label="Your videos" className="space-y-3">
            <ul className="space-y-2">
              {jobs.map((job) => (
                <JobRow
                  key={job.id}
                  job={job}
                  isActive={job.id === selectedJob?.id}
                  onSelect={() => setSelectedId(job.id)}
                  onRemove={() => removeJob(job.id)}
                  disabled={isRunning}
                />
              ))}
            </ul>

            <DropZone onFiles={(files) => void addFiles(files)} compact disabled={isRunning} />
          </section>

          {oversizedJob && (
            <p className="rounded-xl border border-[var(--warning-border)] bg-[var(--warning-bg)] px-4 py-3 text-sm text-[var(--warning-fg)]">
              {oversizedJob.file.name} is {formatBytes(oversizedJob.file.size)}. Files this large
              can run the browser out of memory part-way through. Trimming it shorter first makes
              it far more likely to finish.
            </p>
          )}

          {selectedJob?.status === "probing" && (
            <p className="text-sm text-[var(--foreground-muted)]">Reading video details…</p>
          )}

          {selectedJob?.meta && (
            <>
              <VideoInfoBar meta={selectedJob.meta} />

              <SettingsPanel
                meta={selectedJob.meta}
                settings={settings}
                onChange={setSettings}
                disabled={isRunning}
              />

              {plan && !plan.possible && (
                <p className="rounded-xl border border-[var(--warning-border)] bg-[var(--warning-bg)] px-4 py-3 text-sm text-[var(--warning-fg)]">
                  {plan.impossibleReason}
                </p>
              )}

              {plan?.alreadyFitsTarget && (
                <p className="rounded-xl border border-[var(--border)] bg-[var(--surface-muted)] px-4 py-3 text-sm">
                  This video is already small enough to send — you can use it as it is.
                  Compressing it again would only cost quality.
                </p>
              )}

              {plan?.possible && !isRunning && (
                <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[var(--border)] bg-[var(--surface-muted)] p-4">
                  <p data-testid="size-estimate" className="text-sm">
                    <span className="text-[var(--foreground-muted)]">Should come out around </span>
                    <span className="font-semibold">{formatBytes(plan.estimatedSizeBytes)}</span>
                    <span className="text-[var(--foreground-muted)]">
                      {" "}
                      {estimateComparison(plan.estimatedSizeBytes, selectedJob.file.size)}
                    </span>
                  </p>
                  <button
                    type="button"
                    onClick={handleCompress}
                    className="rounded-xl bg-[var(--accent)] px-6 py-2.5 text-sm font-semibold text-[var(--accent-foreground)] hover:opacity-90"
                  >
                    {jobs.length > 1 ? `Compress all ${jobs.length}` : "Compress"}
                  </button>
                </div>
              )}
            </>
          )}

          {runningJob && (
            <ProgressPanel
              progress={runningJob.progress}
              fileName={runningJob.file.name}
              onCancel={cancel}
            />
          )}

          {selectedJob?.status === "error" && (
            <p className="rounded-xl border border-[var(--border)] px-4 py-3 text-sm text-[var(--danger)]">
              {selectedJob.error} — try a different setting, or a shorter trim.
            </p>
          )}

          {doneJobs.length > 1 && (
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => void handleDownloadAll()}
                className="rounded-xl border border-[var(--border)] px-4 py-2 text-sm font-medium hover:border-[var(--accent)]"
              >
                Save all {doneJobs.length}
              </button>
            </div>
          )}

          {selectedJob?.status === "done" && (
            <ResultPanel
              job={selectedJob}
              targetSizeMB={targetMB}
              onCompressMore={() => handleCompressMore(selectedJob)}
            />
          )}

          <div>
            <button
              type="button"
              onClick={clearAll}
              disabled={isRunning}
              className="text-sm text-[var(--foreground-muted)] underline underline-offset-2 disabled:opacity-40"
            >
              Start over
            </button>
          </div>
        </div>
      )}
    </main>
  );
}
