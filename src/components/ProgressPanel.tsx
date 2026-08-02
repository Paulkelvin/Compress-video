"use client";

import { formatEta, formatPercent } from "@/lib/format";
import type { EncodeProgress } from "@/lib/video/types";

const PHASE_LABELS: Record<string, string> = {
  "loading-core": "Getting the compressor ready…",
  probing: "Reading video details…",
  pass1: "Analysing the video…",
  pass2: "Compressing…",
  encoding: "Compressing…",
  verifying: "Checking audio and video line up…",
  retrying: "Fixing audio sync…",
};

export function ProgressPanel({
  progress,
  fileName,
  onCancel,
}: {
  progress: EncodeProgress;
  fileName: string;
  onCancel: () => void;
}) {
  const label = progress.message ?? PHASE_LABELS[progress.phase] ?? "Working…";
  const pct = Math.round(progress.fraction * 100);
  const eta = formatEta(progress.etaSec);

  return (
    <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="truncate text-sm font-medium">{fileName}</p>
          <p className="mt-0.5 text-sm text-[var(--foreground-muted)]">{label}</p>
        </div>
        <button
          type="button"
          onClick={onCancel}
          className="shrink-0 rounded-lg border border-[var(--border)] px-3 py-1.5 text-sm font-medium hover:border-[var(--danger)] hover:text-[var(--danger)]"
        >
          Cancel
        </button>
      </div>

      <div
        role="progressbar"
        aria-valuenow={pct}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={label}
        className="mt-4 h-2.5 w-full overflow-hidden rounded-full bg-[var(--surface-muted)]"
      >
        <div
          className="h-full rounded-full bg-[var(--accent)] transition-[width] duration-300"
          style={{ width: `${Math.max(pct, 2)}%` }}
        />
      </div>

      <div className="mt-2 flex justify-between text-xs text-[var(--foreground-muted)]">
        <span>{formatPercent(progress.fraction)}</span>
        {eta && <span>{eta}</span>}
      </div>
    </div>
  );
}
