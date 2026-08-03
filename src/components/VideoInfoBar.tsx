"use client";

import { formatBytes, formatDuration } from "@/lib/format";
import type { VideoMeta } from "@/lib/video/types";

function Fact({ label, value, testId }: { label: string; value: string; testId?: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-[var(--foreground-muted)]">{label}</dt>
      <dd data-testid={testId} className="text-sm font-medium truncate">
        {value}
      </dd>
    </div>
  );
}

export function VideoInfoBar({ meta }: { meta: VideoMeta }) {
  return (
    <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-muted)] p-4">
      <dl className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        <Fact label="Length" value={formatDuration(meta.durationSec)} />
        <Fact label="Size now" value={formatBytes(meta.sizeBytes)} testId="current-size" />
        <Fact
          label="Picture size"
          value={meta.width && meta.height ? `${meta.width}×${meta.height}` : "—"}
        />
        {/* Never "Unknown": a file whose frame rate can't be read is a
            variable-rate recording, not a broken one, and saying so next to
            the VFR badge below reads as a fault. */}
        <Fact
          label="Frame rate"
          value={meta.fps > 0 ? `${meta.fps.toFixed(0)} per second` : "Varies"}
        />
      </dl>

      {(meta.isVFR || meta.hasMultipleAudioTracks || !meta.hasAudio) && (
        <ul className="mt-3 flex flex-wrap gap-2">
          {meta.isVFR && (
            <li className="rounded-full border border-[var(--warning-border)] bg-[var(--warning-bg)] px-3 py-1 text-xs text-[var(--warning-fg)]">
              Recorded with a changing frame rate — we&apos;ll keep the sound in step
            </li>
          )}
          {meta.hasMultipleAudioTracks && (
            <li className="rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-1 text-xs text-[var(--foreground-muted)]">
              {meta.audioStreams.length} sound tracks — we&apos;ll keep the first
            </li>
          )}
          {!meta.hasAudio && (
            <li className="rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-1 text-xs text-[var(--foreground-muted)]">
              No sound in this video
            </li>
          )}
        </ul>
      )}
    </div>
  );
}
