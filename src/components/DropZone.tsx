"use client";

import { useCallback, useRef, useState } from "react";

interface DropZoneProps {
  onFiles: (files: File[]) => void;
  compact?: boolean;
  disabled?: boolean;
}

export function DropZone({ onFiles, compact = false, disabled = false }: DropZoneProps) {
  const [isDragging, setIsDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const handleDrop = useCallback(
    (event: React.DragEvent<HTMLDivElement>) => {
      event.preventDefault();
      setIsDragging(false);
      if (disabled) return;
      const files = Array.from(event.dataTransfer.files);
      if (files.length > 0) onFiles(files);
    },
    [onFiles, disabled],
  );

  const openPicker = useCallback(() => {
    if (!disabled) inputRef.current?.click();
  }, [disabled]);

  return (
    <div
      onDragOver={(event) => {
        event.preventDefault();
        if (!disabled) setIsDragging(true);
      }}
      onDragLeave={() => setIsDragging(false)}
      onDrop={handleDrop}
      className={[
        "rounded-2xl border-2 border-dashed transition-colors",
        // Compact is a slim row, not a panel: once a video is loaded this is a
        // secondary action, and a tall box here pushes Compress off screen.
        compact ? "p-2" : "p-10 sm:p-16",
        isDragging
          ? "border-[var(--accent)] bg-[color-mix(in_srgb,var(--accent)_8%,transparent)]"
          : "border-[var(--border)] bg-[var(--surface-muted)]",
        disabled ? "opacity-60" : "",
      ].join(" ")}
    >
      <input
        ref={inputRef}
        type="file"
        accept="video/*,image/*,.mkv,.mov,.m4v,.3gp,.ts,.heic,.heif"
        multiple
        aria-label="Choose videos or pictures to compress"
        className="sr-only"
        disabled={disabled}
        onChange={(event) => {
          const files = Array.from(event.target.files ?? []);
          if (files.length > 0) onFiles(files);
          // Allows re-picking the same file after removing it from the queue.
          event.target.value = "";
        }}
      />

      <div
        className={
          compact
            ? "flex items-center justify-center"
            : "flex flex-col items-center text-center gap-3"
        }
      >
        {!compact && (
          <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            className="w-10 h-10 text-[var(--foreground-muted)]"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
          >
            <path strokeLinecap="round" strokeLinejoin="round" d="M12 16V4m0 0L8 8m4-4 4 4" />
            <path strokeLinecap="round" strokeLinejoin="round" d="M4 16v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" />
          </svg>
        )}

        {!compact && (
          <div>
            <p className="text-xl sm:text-2xl font-semibold">Drop a video or picture here</p>
            <p className="mt-1 text-sm text-[var(--foreground-muted)]">
              Or choose one from your device. It never leaves your phone or computer.
            </p>
          </div>
        )}

        <button
          type="button"
          onClick={openPicker}
          disabled={disabled}
          className={
            compact
              ? "w-full rounded-xl px-4 py-2 text-sm font-medium text-[var(--accent)] hover:bg-[var(--surface)] disabled:opacity-50"
              : "mt-1 rounded-xl bg-[var(--accent)] px-5 py-2.5 text-sm font-semibold text-[var(--accent-foreground)] hover:opacity-90 disabled:opacity-50"
          }
        >
          {compact ? "+ Add another file" : "Choose a file"}
        </button>
      </div>
    </div>
  );
}
