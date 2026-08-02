"use client";

import { formatBytes } from "@/lib/format";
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
        "flex items-center gap-3 rounded-xl border px-3 py-2.5",
        isActive ? "border-[var(--accent)]" : "border-[var(--border)]",
      ].join(" ")}
    >
      <button
        type="button"
        onClick={onSelect}
        className="min-w-0 flex-1 text-left"
        aria-current={isActive ? "true" : undefined}
      >
        <span className="block truncate text-sm font-medium">{job.file.name}</span>
        <span className="block text-xs text-[var(--foreground-muted)]">
          {STATUS_LABEL[job.status]}
          {job.result
            ? ` · ${formatBytes(job.file.size)} → ${formatBytes(job.result.sizeBytes)}`
            : ` · ${formatBytes(job.file.size)}`}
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
