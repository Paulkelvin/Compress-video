"use client";

import { formatBytes, formatDuration } from "@/lib/format";
import type { Job } from "@/hooks/useCompressor";

const STATUS_LABEL: Record<Job["status"], string> = {
  probing: "Reading…",
  ready: "Ready",
  queued: "Waiting",
  running: "Compressing…",
  done: "Done",
  error: "Couldn't do it",
  cancelled: "Stopped",
};

export function JobRow({
  job,
  isActive,
  onSelect,
  onRemove,
  disabled,
}: {
  job: Job;
  isActive: boolean;
  onSelect: () => void;
  onRemove: () => void;
  disabled: boolean;
}) {
  return (
    <li
      className={[
        "flex items-center gap-3 rounded-xl border p-2",
        isActive ? "border-[var(--accent)]" : "border-[var(--border)]",
      ].join(" ")}
    >
      <button type="button" onClick={onSelect} className="flex min-w-0 flex-1 items-center gap-3 text-left">
        <span className="relative block h-12 w-20 shrink-0 overflow-hidden rounded-lg bg-[var(--surface-muted)]">
          {job.kind === "image" || job.posterUrl ? (
            // A plain img: for video this is a runtime-generated data URL,
            // and for a picture it's the file itself — the image optimiser
            // can't process either and doesn't need to.
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={job.kind === "image" ? job.originalUrl : (job.posterUrl ?? undefined)}
              alt=""
              className="h-full w-full object-cover"
            />
          ) : (
            <span className="flex h-full w-full items-center justify-center text-[var(--foreground-muted)]">
              <svg aria-hidden="true" viewBox="0 0 24 24" className="h-5 w-5" fill="currentColor">
                <path d="M4 5h16a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Zm6 3.5v7l6-3.5-6-3.5Z" />
              </svg>
            </span>
          )}
        </span>

        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium">{job.file.name}</span>
          {/* The outcome is reported by the result card; this stays a queue
              status so the same numbers aren't stated twice. */}
          <span className="block text-xs text-[var(--foreground-muted)]">
            {STATUS_LABEL[job.status]}
            {" · "}
            {formatBytes(job.file.size)}
            {job.meta && job.meta.durationSec > 0 && ` · ${formatDuration(job.meta.durationSec)}`}
          </span>
        </span>
      </button>

      <button
        type="button"
        onClick={onRemove}
        disabled={disabled}
        aria-label={`Remove ${job.file.name}`}
        className="shrink-0 rounded-lg px-2 py-1 text-sm text-[var(--foreground-muted)] hover:text-[var(--danger)] disabled:opacity-40"
      >
        ✕
      </button>
    </li>
  );
}
