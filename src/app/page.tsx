"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { ActionCard } from "@/components/ActionCard";
import { CollapsibleSection } from "@/components/CollapsibleSection";
import { ImageActionCard } from "@/components/ImageActionCard";
import { ImageResultPanel } from "@/components/ImageResultPanel";
import { ImageSettingsPanel } from "@/components/ImageSettingsPanel";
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
import { resolveImagePlan } from "@/lib/image/plan";
import {
  BASE_IMAGE_SETTINGS,
  imageSettingsForFile,
  loadSavedImageSettings,
  saveImageSettings,
} from "@/lib/image/saved-settings";
import type { ImageSettings } from "@/lib/image/types";
import { createZip, uniqueNames } from "@/lib/zip";
import type { CompressionSettings } from "@/lib/video/types";

export default function Home() {
  const { jobs, isRunning, addFiles, compressAll, cancel, removeJob, clearAll } = useCompressor();
  const [settings, setSettings] = useState<CompressionSettings>(BASE_SETTINGS);
  const [imageSettings, setImageSettings] = useState<ImageSettings>(BASE_IMAGE_SETTINGS);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // Settings are seeded from the first file's size; this stops a later file
  // from resetting a target the user has since chosen themselves.
  const seededRef = useRef(false);
  const imageSeededRef = useRef(false);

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
  const firstImageSize = jobs.find((job) => job.imageMeta)?.file.size ?? 0;

  // Seed from what was used last time, sized against the file actually loaded.
  useEffect(() => {
    if (seededRef.current || firstReadySize <= 0) return;
    seededRef.current = true;
    setSettings(settingsForFile(loadSavedSettings(), firstReadySize));
  }, [firstReadySize]);

  // Images remember their own settings: a size that suits a photo has nothing
  // to do with one that suits a video.
  useEffect(() => {
    if (imageSeededRef.current || firstImageSize <= 0) return;
    imageSeededRef.current = true;
    setImageSettings(imageSettingsForFile(loadSavedImageSettings(), firstImageSize));
  }, [firstImageSize]);

  const handleSettingsChange = useCallback((next: CompressionSettings) => {
    setSettings(next);
    saveSettings(next);
  }, []);

  const handleImageSettingsChange = useCallback((next: ImageSettings) => {
    setImageSettings(next);
    saveImageSettings(next);
  }, []);

  const plan = useMemo(
    () => (selectedJob?.meta ? resolvePlan(selectedJob.meta, settings) : null),
    [selectedJob, settings],
  );

  const imagePlan = useMemo(
    () => (selectedJob?.imageMeta ? resolveImagePlan(selectedJob.imageMeta, imageSettings) : null),
    [selectedJob, imageSettings],
  );

  const runningJob = jobs.find((job) => job.status === "running" || job.status === "queued");
  const doneJobs = jobs.filter(
    (job) => job.status === "done" && (job.result || job.imageResult),
  );
  const oversizedJob = jobs.find((job) => job.file.size > LARGE_FILE_WARN_BYTES);

  const handleCompress = useCallback(() => {
    void compressAll(settings, imageSettings);
  }, [compressAll, settings, imageSettings]);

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
      void compressAll(tighter, imageSettings, [job.id]);
    },
    [compressAll, settings, imageSettings, handleSettingsChange],
  );

  /** The image equivalent: aim well under whatever the last attempt produced. */
  const handleImageCompressMore = useCallback(
    (job: Job) => {
      const achieved = job.imageResult?.sizeBytes ?? null;
      const tighter: ImageSettings =
        achieved != null
          ? {
              ...imageSettings,
              mode: "targetSize",
              fidelity: "looksIdentical",
              targetSizeBytes: Math.max(20 * 1024, Math.round(achieved * 0.6)),
            }
          : { ...imageSettings, mode: "quality", quality: "maximum" };
      handleImageSettingsChange(tighter);
      void compressAll(settings, tighter, [job.id]);
    },
    [compressAll, settings, imageSettings, handleImageSettingsChange],
  );

  /** One archive rather than a burst of downloads the browser may block. */
  const handleDownloadAll = useCallback(async () => {
    setNotice(null);
    try {
      // Videos and images share the archive; both carry a blob and a name.
      const results: Array<{ blob: Blob; fileName: string }> = [];
      for (const job of doneJobs) {
        const produced = job.result ?? job.imageResult;
        if (produced) results.push({ blob: produced.blob, fileName: produced.fileName });
      }
      const names = uniqueNames(results.map((result) => result.fileName));
      const entries = await Promise.all(
        results.map(async (result, index) => ({
          name: names[index],
          data: new Uint8Array(await result.blob.arrayBuffer()),
        })),
      );
      const zip = createZip(entries);
      await saveFile(zip, "smaller-files.zip", "application/zip");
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
          <h1 className="text-2xl font-semibold sm:text-3xl">Make a file small enough to send</h1>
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

  return (
    <main className="mx-auto w-full max-w-4xl flex-1 px-4 py-8 sm:py-12">
      <header className="mb-6">
        <h1 className="text-xl font-semibold sm:text-2xl">Make a file small enough to send</h1>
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

        {/* The one thing to do, kept on screen. Everything below refines it. */}
        {selectedJob?.imageMeta && !isRunning && (
          <ImageActionCard
            meta={selectedJob.imageMeta}
            settings={imageSettings}
            onChange={handleImageSettingsChange}
            plan={imagePlan}
            jobCount={jobs.length}
            isRunning={isRunning}
            onCompress={handleCompress}
            onUseOriginal={() => void handleUseOriginal(selectedJob)}
          />
        )}

        {selectedJob?.meta && !isRunning && (
          <ActionCard
            settings={settings}
            onChange={handleSettingsChange}
            plan={plan}
            sourceBytes={selectedJob.file.size}
            jobCount={jobs.length}
            isRunning={isRunning}
            onCompress={handleCompress}
            onUseOriginal={() => void handleUseOriginal(selectedJob)}
          />
        )}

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
          <p className="text-sm text-[var(--foreground-muted)]">
            Reading {selectedJob.kind === "image" ? "picture" : "video"} details…
          </p>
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
        {selectedJob?.imageMeta && selectedJob.imageResult && (
          <ImageResultPanel
            job={selectedJob}
            meta={selectedJob.imageMeta}
            result={selectedJob.imageResult}
            targetSizeBytes={imagePlan?.targetSizeBytes ?? null}
            onCompressMore={() => handleImageCompressMore(selectedJob)}
          />
        )}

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

        {/*
          Folded behind a toggle on a phone — the action card above already
          does the whole job without these — and open by default with the
          room a wider screen has to spare.
        */}
        {selectedJob?.imageMeta && (
          <CollapsibleSection title="More picture settings">
            <ImageSettingsPanel
              meta={selectedJob.imageMeta}
              settings={imageSettings}
              onChange={handleImageSettingsChange}
              disabled={isRunning}
            />
          </CollapsibleSection>
        )}

        {selectedJob?.meta && (
          <CollapsibleSection title="Video details & more settings">
            <VideoInfoBar meta={selectedJob.meta} />

            <SettingsPanel
              meta={selectedJob.meta}
              settings={settings}
              onChange={handleSettingsChange}
              estimatedSizeBytes={plan?.possible ? plan.estimatedSizeBytes : null}
              disabled={isRunning}
            />
          </CollapsibleSection>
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
