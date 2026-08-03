"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ComparePlayer } from "./ComparePlayer";
import { formatBytes, reductionLabel } from "@/lib/format";
import { saveFile } from "@/lib/video/save-file";
import { blobToFile, canShareFile, shareFile } from "@/lib/video/share";
import type { Job } from "@/hooks/useCompressor";

interface ResultPanelProps {
  job: Job;
  onCompressMore: () => void;
  targetSizeBytes: number | null;
}

export function ResultPanel({ job, onCompressMore, targetSizeBytes }: ResultPanelProps) {
  const [notice, setNotice] = useState<string | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);
  const { result, resultUrl, originalUrl, posterUrl } = job;

  // Bring the outcome into view: on a phone the result would otherwise be
  // several screens below the button that produced it.
  useEffect(() => {
    if (!result) return;
    containerRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [result]);

  // A plain derivation, not state: this component only ever renders on the
  // client, where navigator is available.
  const shareable = useMemo(
    () => (result ? canShareFile(blobToFile(result.blob, result.fileName, result.mimeType)) : false),
    [result],
  );

  if (!result || !resultUrl) return null;

  const overTarget = targetSizeBytes != null && result.sizeBytes > targetSizeBytes;

  const handleSave = async () => {
    setNotice(null);
    try {
      await saveFile(result.blob, result.fileName, result.mimeType);
    } catch {
      setNotice("Couldn't save the file. Try again, or use your browser's download menu.");
    }
  };

  const handleShare = async () => {
    setNotice(null);
    const outcome = await shareFile(
      blobToFile(result.blob, result.fileName, result.mimeType),
      result.fileName,
    );
    if (outcome === "failed") setNotice("Couldn't open the share sheet. You can save it instead.");
  };

  return (
    <div
      ref={containerRef}
      className="scroll-mt-4 space-y-5 rounded-2xl border-2 border-[var(--accent)] bg-[var(--surface)] p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="truncate text-sm text-[var(--foreground-muted)]">{job.file.name}</p>
          <p data-testid="result-summary" className="mt-1 text-xl font-semibold">
            {reductionLabel(job.file.size, result.sizeBytes)}
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          {shareable && (
            <button
              type="button"
              onClick={handleShare}
              className="rounded-xl bg-[var(--accent)] px-5 py-2.5 text-sm font-semibold text-[var(--accent-foreground)] hover:opacity-90"
            >
              Share
            </button>
          )}
          <button
            type="button"
            onClick={handleSave}
            className={[
              "rounded-xl px-5 py-2.5 text-sm font-semibold",
              shareable
                ? "border border-[var(--border)] hover:border-[var(--accent)]"
                : "bg-[var(--accent)] text-[var(--accent-foreground)] hover:opacity-90",
            ].join(" ")}
          >
            Save the video
          </button>
        </div>
      </div>

      {notice && <p className="text-sm text-[var(--danger)]">{notice}</p>}

      {result.keptOriginal && (
        <p className="rounded-xl border border-[var(--warning-border)] bg-[var(--warning-bg)] px-4 py-3 text-sm text-[var(--warning-fg)]">
          Compressing this one came out <em>bigger</em> than the original, so we&apos;ve given you
          the original back, untouched. It&apos;s already about as small as it goes. Trimming it,
          or dropping the picture size, is what will help now.
        </p>
      )}

      {result.driftUnresolved && (
        <p className="rounded-xl border border-[var(--warning-border)] bg-[var(--warning-bg)] px-4 py-3 text-sm text-[var(--warning-fg)]">
          The sound and picture in this one still end{" "}
          {Math.round(result.driftMs)}ms apart, which is more than we&apos;re happy with. Play the
          end below before you send it — if it sounds off, trimming the video or removing the
          sound will avoid it.
        </p>
      )}

      {result.retried && !result.driftUnresolved && (
        <p className="rounded-xl border border-[var(--warning-border)] bg-[var(--warning-bg)] px-4 py-3 text-sm text-[var(--warning-fg)]">
          The first attempt drifted out of sync, so we redid it with the timing locked. Have a
          listen at the end to confirm it sounds right.
        </p>
      )}

      {overTarget && !result.keptOriginal && (
        <div className="rounded-xl border border-[var(--warning-border)] bg-[var(--warning-bg)] px-4 py-3 text-sm text-[var(--warning-fg)]">
          <p>
            This came out at {formatBytes(result.sizeBytes)}, still over the{" "}
            {formatBytes(targetSizeBytes)} you asked for.
          </p>
          <button
            type="button"
            onClick={onCompressMore}
            className="mt-2 rounded-lg border border-[var(--warning-border)] px-3 py-1.5 font-medium"
          >
            Squeeze it further
          </button>
        </div>
      )}

      <ComparePlayer
        originalUrl={originalUrl}
        compressedUrl={resultUrl}
        posterUrl={posterUrl}
        durationSec={result.outDurationSec || result.inDurationSec}
      />

      {!overTarget && !result.keptOriginal && (
        <button
          type="button"
          onClick={onCompressMore}
          className="text-sm text-[var(--accent)] underline underline-offset-2"
        >
          Still too big? Squeeze it further
        </button>
      )}
    </div>
  );
}
