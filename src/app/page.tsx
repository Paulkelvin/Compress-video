"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { DropZone } from "@/components/DropZone";
import { JobRow } from "@/components/JobRow";
import { ProgressPanel } from "@/components/ProgressPanel";
import { ResultPanel } from "@/components/ResultPanel";
import { SettingsPanel } from "@/components/SettingsPanel";
import { VideoInfoBar } from "@/components/VideoInfoBar";
import { useCompressor, type Job } from "@/hooks/useCompressor";
import { formatBytes } from "@/lib/format";
import { resolvePlan } from "@/lib/video/plan";
import { saveFile } from "@/lib/video/save-file";
import { BASE_SETTINGS, loadSavedSettings, saveSettings, settingsForFile } from "@/lib/video/saved-settings";
import { canShareFile, shareFile } from "@/lib/video/share";
import {
  LARGE_FILE_WARN_BYTES,
  getServerSupportSnapshot,
  getSupportSnapshot,
  subscribeToSupport,
} from "@/lib/video/support";
import { createZip, uniqueNames } from "@/lib/zip";
import type { CompressionSettings } from "@/lib/video/types";

export default function Home() {
  const { jobs, isRunning, addFiles, compressAll, cancel, removeJob, clearAll } = useCompressor();
  const [settings, setSettings] = useState<CompressionSettings>(BASE_SETTINGS);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // Settings are seeded from the first file's size; this stops a later file
  // from resetting a target the user has since chosen themselves.
  const seededRef = useRef(false);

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

  const firstReadySize = jobs.find((job) => job.meta)?.file.size ?? 0;

  // Seed from what was used last time, sized against the file actually loaded.
  useEffect(() => {
    if (seededRef.current || firstReadySize <= 0) return;
    seededRef.current = true;
    setSettings(settingsForFile(loadSavedSettings(), firstReadySize));
  }, [firstReadySize]);

  const handleSettingsChange = useCallback((next: CompressionSettings) => {
    setSettings(next);
    saveSettings(next);
  }, []);

  const plan = useMemo(
    () => (selectedJob?.meta ? resolvePlan(selectedJob.meta, settings) : null),
    [selectedJob, settings],
  );

  const runningJob = jobs.find((job) => job.status === "running" || job.status === "queued");
  const doneJobs = jobs.filter((job) => job.status === "done" && job.result);
  const oversizedJob = jobs.find((job) => job.file.size > LARGE_FILE_WARN_BYTES);

  const handleCompress = useCallback(() => {
    void compressAll(settings);
  }, [compressAll, settings]);

  /** Re-runs with meaningfully tighter settings than the attempt just finished. */
  const handleCompressMore = useCallback(
    (job: Job) => {
      const achieved = job.result?.sizeBytes ?? null;
      const tighter: CompressionSettings =
        achieved != null
          ? { ...settings, mode: "targetSize", targetSizeBytes: Math.max(64 * 1024, Math.round(achieved * 0.6)) }
          : {
              ...settings,
              mode: "quality",
              quality: settings.quality === "light" ? "balanced" : "maximum",
            };
      handleSettingsChange(tighter);
      // Only this video — the rest of the batch keeps the results it has.
      void compressAll(tighter, [job.id]);
    },
    [compressAll, settings, handleSettingsChange],
  );

  /** One archive rather than a burst of downloads the browser may block. */
  const handleDownloadAll = useCallback(async () => {
    setNotice(null);
    try {
      const results = doneJobs.flatMap((job) => (job.result ? [job.result] : []));
      const names = uniqueNames(results.map((result) => result.fileName));
      const entries = await Promise.all(
        results.map(async (result, index) => ({
          name: names[index],
          data: new Uint8Array(await result.blob.arrayBuffer()),
        })),
      );
      const zip = createZip(entries);
      await saveFile(zip, "smaller-videos.zip", "application/zip");
    } catch {
      setNotice("Couldn't build the zip. You can still save each video on its own.");
    }
  }, [doneJobs]);

  /** For a file that already fits: hand it straight on, no encode. */
  const handleUseOriginal = useCallback(
    async (job: Job) => {
      setNotice(null);
      if (canShareFile(job.file)) {
        const outcome = await shareFile(job.file, job.file.name);
        if (outcome !== "failed") return;
      }
      try {
        await saveFile(job.file, job.file.name, job.file.type || "video/mp4");
      } catch {
        setNotice("Couldn't save the file. Try your browser's download menu.");
      }
    },
    [],
  );

  if (support.status === "unsupported") {
    return (
      <main className="mx-auto flex min-h-full w-full max-w-2xl flex-col justify-center px-4 py-16">
        <h1 className="text-2xl font-semibold">{support.title}</h1>
        <p className="mt-3 text-[var(--foreground-muted)]">{support.detail}</p>
      </main>
    );
  }

  // The drop zone owns the first screen: one thing to do, nothing else to read.
  if (jobs.length === 0) {
    return (
      <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col justify-center px-4 py-10 sm:py-16">
        <header className="mb-8 text-center">
          <h1 className="text-2xl font-semibold sm:text-3xl">Make a video small enough to send</h1>
          <p className="mt-2 text-[var(--foreground-muted)]">
            It all happens on your device. Nothing is uploaded, there&apos;s no sign-up, and no
            watermark on what comes out.
          </p>
        </header>
        <DropZone onFiles={(files) => void addFiles(files)} />
      </main>
    );
  }

  const showResult = selectedJob?.status === "done" && selectedJob.result;
  const canCompress = plan?.possible && plan.canReduce && !plan.alreadyFitsTarget;

  return (
    <main className="mx-auto w-full max-w-4xl flex-1 px-4 py-8 sm:py-12">
      <header className="mb-6">
        <h1 className="text-xl font-semibold sm:text-2xl">Make a video small enough to send</h1>
      </header>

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

        {notice && (
          <p className="rounded-xl border border-[var(--border)] px-4 py-3 text-sm text-[var(--danger)]">
            {notice}
          </p>
        )}

        {oversizedJob && (
          <p className="rounded-xl border border-[var(--warning-border)] bg-[var(--warning-bg)] px-4 py-3 text-sm text-[var(--warning-fg)]">
            {oversizedJob.file.name} is {formatBytes(oversizedJob.file.size)}. Files this large can
            run the browser out of memory part-way through. Trimming it shorter first makes it far
            more likely to finish.
          </p>
        )}

        {selectedJob?.status === "probing" && (
          <p className="text-sm text-[var(--foreground-muted)]">Reading video details…</p>
        )}

        {selectedJob?.status === "error" && (
          <p className="rounded-xl border border-[var(--border)] px-4 py-3 text-sm text-[var(--danger)]">
            {selectedJob.error}
          </p>
        )}

        {runningJob && (
          <ProgressPanel
            progress={runningJob.progress}
            fileName={runningJob.file.name}
            onCancel={cancel}
          />
        )}

        {/* The outcome sits directly under the action that produced it. */}
        {showResult && selectedJob && (
          <ResultPanel
            job={selectedJob}
            targetSizeBytes={plan?.targetSizeBytes ?? null}
            onCompressMore={() => handleCompressMore(selectedJob)}
          />
        )}

        {doneJobs.length > 1 && (
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => void handleDownloadAll()}
              className="rounded-xl border border-[var(--border)] px-4 py-2 text-sm font-medium hover:border-[var(--accent)]"
            >
              Save all {doneJobs.length} as a zip
            </button>
          </div>
        )}

        {selectedJob?.meta && (
          <>
            <VideoInfoBar meta={selectedJob.meta} />

            <SettingsPanel
              meta={selectedJob.meta}
              settings={settings}
              onChange={handleSettingsChange}
              estimatedSizeBytes={plan?.possible ? plan.estimatedSizeBytes : null}
              disabled={isRunning}
            />

            {/* Already small enough: the job is done, so offer the file
                rather than an encode that would only cost quality. */}
            {plan?.alreadyFitsTarget && (
              <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[var(--border)] bg-[var(--surface-muted)] p-4">
                <p className="text-sm">
                  <span className="font-semibold">This is already small enough.</span>{" "}
                  <span className="text-[var(--foreground-muted)]">
                    At {formatBytes(selectedJob.file.size)} it&apos;s under the{" "}
                    {formatBytes(plan.targetSizeBytes ?? 0)} you asked for — compressing it again
                    would only cost quality.
                  </span>
                </p>
                <button
                  type="button"
                  onClick={() => void handleUseOriginal(selectedJob)}
                  className="rounded-xl bg-[var(--accent)] px-5 py-2.5 text-sm font-semibold text-[var(--accent-foreground)] hover:opacity-90"
                >
                  Use it as it is
                </button>
              </div>
            )}

            {plan && !plan.possible && (
              <p className="rounded-xl border border-[var(--warning-border)] bg-[var(--warning-bg)] px-4 py-3 text-sm text-[var(--warning-fg)]">
                {plan.impossibleReason}
              </p>
            )}

            {plan?.possible && !plan.alreadyFitsTarget && !plan.canReduce && (
              <p
                data-testid="no-reduction"
                className="rounded-xl border border-[var(--warning-border)] bg-[var(--warning-bg)] px-4 py-3 text-sm text-[var(--warning-fg)]"
              >
                These settings wouldn&apos;t make this file any smaller — it&apos;s already about
                as compact as this video gets. Trimming it, or dropping the picture size, is what
                will help.
              </p>
            )}

            {canCompress && !isRunning && (
              <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[var(--border)] bg-[var(--surface-muted)] p-4">
                <p data-testid="size-estimate" className="text-sm">
                  <span className="text-[var(--foreground-muted)]">Should come out around </span>
                  <span className="font-semibold">{formatBytes(plan!.estimatedSizeBytes)}</span>
                  <span className="text-[var(--foreground-muted)]">
                    {" "}
                    — down from {formatBytes(selectedJob.file.size)}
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
    </main>
  );
}
