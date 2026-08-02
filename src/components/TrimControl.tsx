"use client";

import { formatDuration } from "@/lib/format";
import type { TrimRange } from "@/lib/video/types";

interface TrimControlProps {
  durationSec: number;
  value: TrimRange | null;
  onChange: (value: TrimRange | null) => void;
}

/** Long enough that trimming is usually the biggest win available. */
export const LONG_VIDEO_SEC = 120;

export function TrimControl({ durationSec, value, onChange }: TrimControlProps) {
  const start = value?.startSec ?? 0;
  const end = value?.endSec ?? durationSec;
  const isTrimmed = start > 0 || end < durationSec;

  const update = (nextStart: number, nextEnd: number) => {
    // Keep at least a second between the handles so the range stays usable.
    const clampedStart = Math.max(0, Math.min(nextStart, durationSec - 1));
    const clampedEnd = Math.min(durationSec, Math.max(nextEnd, clampedStart + 1));
    if (clampedStart <= 0 && clampedEnd >= durationSec) onChange(null);
    else onChange({ startSec: clampedStart, endSec: clampedEnd });
  };

  return (
    <div className="space-y-3">
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-sm font-medium">Cut the video shorter</span>
        <span className="text-sm text-[var(--foreground-muted)]">
          {isTrimmed
            ? `Keeping ${formatDuration(end - start)} of ${formatDuration(durationSec)}`
            : `Keeping all ${formatDuration(durationSec)}`}
        </span>
      </div>

      {durationSec >= LONG_VIDEO_SEC && !isTrimmed && (
        <p className="text-sm text-[var(--foreground-muted)]">
          This one is fairly long. Cutting even 20 seconds shrinks it more than any quality
          setting will.
        </p>
      )}

      <div className="space-y-2">
        <label className="block">
          <span className="text-xs text-[var(--foreground-muted)]">
            Start at {formatDuration(start)}
          </span>
          <input
            type="range"
            min={0}
            max={Math.max(durationSec, 1)}
            step={0.1}
            value={start}
            onChange={(event) => update(Number(event.target.value), end)}
            className="w-full"
          />
        </label>

        <label className="block">
          <span className="text-xs text-[var(--foreground-muted)]">
            End at {formatDuration(end)}
          </span>
          <input
            type="range"
            min={0}
            max={Math.max(durationSec, 1)}
            step={0.1}
            value={end}
            onChange={(event) => update(start, Number(event.target.value))}
            className="w-full"
          />
        </label>
      </div>

      {isTrimmed && (
        <button
          type="button"
          onClick={() => onChange(null)}
          className="text-sm text-[var(--accent)] underline underline-offset-2"
        >
          Use the whole video
        </button>
      )}
    </div>
  );
}
