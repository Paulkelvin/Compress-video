"use client";

import { useCallback } from "react";
import { formatBytes, formatDuration } from "@/lib/format";
import type { TrimRange } from "@/lib/video/types";

interface TrimControlProps {
  durationSec: number;
  value: TrimRange | null;
  onChange: (value: TrimRange | null) => void;
  /** Predicted output size for the current range, shown live while dragging. */
  estimatedSizeBytes: number | null;
  disabled?: boolean;
}

/** Long enough that trimming is usually the biggest win available. */
export const LONG_VIDEO_SEC = 120;

/** Keeps the two handles from crossing or meeting. */
const MIN_SPAN_SEC = 1;

/**
 * One track, two handles — the mental model people already have for trimming.
 *
 * Built from two overlaid range inputs rather than a bespoke pointer
 * implementation: that keeps native keyboard support, focus rings and
 * screen-reader semantics for free. The inputs are transparent and only their
 * thumbs accept pointer events, so the painted track below shows through.
 */
export function TrimControl({
  durationSec,
  value,
  onChange,
  estimatedSizeBytes,
  disabled,
}: TrimControlProps) {
  const max = Math.max(durationSec, MIN_SPAN_SEC);
  const start = value?.startSec ?? 0;
  const end = value?.endSec ?? durationSec;
  const isTrimmed = start > 0.05 || end < durationSec - 0.05;

  const update = useCallback(
    (nextStart: number, nextEnd: number) => {
      const clampedStart = Math.max(0, Math.min(nextStart, max - MIN_SPAN_SEC));
      const clampedEnd = Math.min(max, Math.max(nextEnd, clampedStart + MIN_SPAN_SEC));
      if (clampedStart <= 0 && clampedEnd >= durationSec) onChange(null);
      else onChange({ startSec: clampedStart, endSec: clampedEnd });
    },
    [max, durationSec, onChange],
  );

  const startPct = (start / max) * 100;
  const endPct = (end / max) * 100;
  const keptSec = end - start;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <span className="text-sm font-medium">Cut it shorter</span>
        <span className="text-sm text-[var(--foreground-muted)]">
          Keeping {formatDuration(keptSec)}
          {isTrimmed ? ` of ${formatDuration(durationSec)}` : ""}
          {estimatedSizeBytes != null && ` · about ${formatBytes(estimatedSizeBytes)}`}
        </span>
      </div>

      <div className="relative h-9 select-none">
        {/* Painted track. The inputs above are transparent apart from thumbs. */}
        <div className="pointer-events-none absolute inset-x-0 top-1/2 h-1.5 -translate-y-1/2 rounded-full bg-[var(--surface-muted)] ring-1 ring-inset ring-[var(--border)]" />
        <div
          className="pointer-events-none absolute top-1/2 h-1.5 -translate-y-1/2 rounded-full bg-[var(--accent)]"
          style={{ left: `${startPct}%`, width: `${Math.max(endPct - startPct, 0)}%` }}
        />

        <input
          type="range"
          min={0}
          max={max}
          step={0.1}
          value={start}
          disabled={disabled}
          aria-label="Start of the part to keep"
          aria-valuetext={formatDuration(start)}
          onChange={(event) => update(Number(event.target.value), end)}
          className="trim-handle absolute inset-x-0 top-0 h-9 w-full appearance-none bg-transparent"
        />
        <input
          type="range"
          min={0}
          max={max}
          step={0.1}
          value={end}
          disabled={disabled}
          aria-label="End of the part to keep"
          aria-valuetext={formatDuration(end)}
          onChange={(event) => update(start, Number(event.target.value))}
          className="trim-handle absolute inset-x-0 top-0 h-9 w-full appearance-none bg-transparent"
        />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--foreground-muted)]">
        <span>Starts at {formatDuration(start)}</span>
        <span>Ends at {formatDuration(end)}</span>
      </div>

      {durationSec >= LONG_VIDEO_SEC && !isTrimmed && (
        <p className="text-sm text-[var(--foreground-muted)]">
          This one is fairly long. Cutting even 20 seconds shrinks it more than any quality
          setting will.
        </p>
      )}

      {isTrimmed && (
        <button
          type="button"
          onClick={() => onChange(null)}
          disabled={disabled}
          className="text-sm text-[var(--accent)] underline underline-offset-2 disabled:opacity-50"
        >
          Use the whole video
        </button>
      )}
    </div>
  );
}
