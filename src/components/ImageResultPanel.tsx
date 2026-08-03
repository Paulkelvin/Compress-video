"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { PixelPeep } from "./PixelPeep";
import { formatBytes, reductionLabel } from "@/lib/format";
import { saveFile } from "@/lib/video/save-file";
import { blobToFile, canShareFile, shareFile } from "@/lib/video/share";
import type { Job } from "@/hooks/useCompressor";
import type { ImageMeta, ImageResult } from "@/lib/image/types";

interface ImageResultPanelProps {
  job: Job;
  meta: ImageMeta;
  result: ImageResult;
  onCompressMore: () => void;
  targetSizeBytes: number | null;
}

export function ImageResultPanel({
  job,
  meta,
  result,
  onCompressMore,
  targetSizeBytes,
}: ImageResultPanelProps) {
  const [notice, setNotice] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    containerRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [result]);

  const shareable = useMemo(
    () => canShareFile(blobToFile(result.blob, result.fileName, result.mimeType)),
    [result],
  );

  if (!job.resultUrl) return null;

  const resized = result.width !== meta.width || result.height !== meta.height;
  const formatChanged = result.format !== meta.format;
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
          <p className="mt-1 text-sm text-[var(--foreground-muted)]">
            {resized
              ? `${meta.width}×${meta.height} → ${result.width}×${result.height}`
              : `${result.width}×${result.height}`}
            {formatChanged && ` · saved as ${result.format.toUpperCase()}`}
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
            Save the picture
          </button>
        </div>
      </div>

      {notice && <p className="text-sm text-[var(--danger)]">{notice}</p>}

      {result.keptOriginal && (
        <p className="rounded-xl border border-[var(--warning-border)] bg-[var(--warning-bg)] px-4 py-3 text-sm text-[var(--warning-fg)]">
          Compressing this one came out <em>bigger</em> than the original, so you have the original
          back, untouched. It&apos;s already about as small as it goes — a smaller picture size is
          what would help.
        </p>
      )}

      {formatChanged && !result.keptOriginal && (
        <p className="rounded-xl border border-[var(--border)] bg-[var(--surface-muted)] px-4 py-3 text-sm text-[var(--foreground-muted)]">
          Saved as {result.format.toUpperCase()} rather than {meta.format.toUpperCase()}:{" "}
          {meta.recommendationReason}
        </p>
      )}

      {result.iccDropped && (
        <p className="rounded-xl border border-[var(--warning-border)] bg-[var(--warning-bg)] px-4 py-3 text-sm text-[var(--warning-fg)]">
          This format can&apos;t carry the original colour profile, so colours may shift a little.
          JPEG or WebP would keep it.
        </p>
      )}

      {overTarget && !result.keptOriginal && (
        <div className="rounded-xl border border-[var(--warning-border)] bg-[var(--warning-bg)] px-4 py-3 text-sm text-[var(--warning-fg)]">
          <p>
            This came out at {formatBytes(result.sizeBytes)}, still over the{" "}
            {formatBytes(targetSizeBytes)} you asked for. A smaller picture size will get there.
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

      <PixelPeep
        originalUrl={job.originalUrl}
        compressedUrl={job.resultUrl}
        width={result.width}
        height={result.height}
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
