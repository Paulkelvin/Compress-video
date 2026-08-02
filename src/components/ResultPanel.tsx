"use client";

import { useState } from "react";
import { ComparePlayer } from "./ComparePlayer";
import { formatBytes, reductionLabel } from "@/lib/format";
import { saveFile } from "@/lib/video/save-file";
import type { Job } from "@/hooks/useCompressor";

interface ResultPanelProps {
  job: Job;
  onCompressMore: () => void;
  targetSizeMB: number | null;
}

export function ResultPanel({ job, onCompressMore, targetSizeMB }: ResultPanelProps) {
  const [saveError, setSaveError] = useState<string | null>(null);
  const { result, resultUrl, originalUrl, meta } = job;
  if (!result || !resultUrl) return null;

  const overTarget =
    targetSizeMB != null && result.sizeBytes > targetSizeMB * 1024 * 1024;

  const handleDownload = async () => {
    setSaveError(null);
    try {
      await saveFile(result.blob, result.fileName, result.mimeType);
    } catch {
      setSaveError("Couldn't save the file. Try again, or use your browser's download menu.");
    }
  };

  return (
    <div className="space-y-5 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="truncate text-sm text-[var(--foreground-muted)]">{job.file.name}</p>
          <p data-testid="result-summary" className="mt-1 text-xl font-semibold">
            {reductionLabel(job.file.size, result.sizeBytes)}
          </p>
        </div>
        <button
          type="button"
          onClick={handleDownload}
          className="rounded-xl bg-[var(--accent)] px-5 py-2.5 text-sm font-semibold text-[var(--accent-foreground)] hover:opacity-90"
        >
          Save the video
        </button>
      </div>

      {saveError && <p className="text-sm text-[var(--danger)]">{saveError}</p>}

      {result.retried && (
        <p className="rounded-xl border border-[var(--warning-border)] bg-[var(--warning-bg)] px-4 py-3 text-sm text-[var(--warning-fg)]">
          The first attempt drifted out of sync, so we redid it with the timing locked. Have a
          listen at the end to confirm it sounds right.
        </p>
      )}

      {overTarget && (
        <div className="rounded-xl border border-[var(--warning-border)] bg-[var(--warning-bg)] px-4 py-3 text-sm text-[var(--warning-fg)]">
          <p>
            This came out at {formatBytes(result.sizeBytes)}, still over your {targetSizeMB} MB
            limit.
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

      {meta && (
        <ComparePlayer
          originalUrl={originalUrl}
          compressedUrl={resultUrl}
          durationSec={result.outDurationSec || result.inDurationSec}
        />
      )}

      {!overTarget && (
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
