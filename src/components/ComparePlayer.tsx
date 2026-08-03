"use client";

import { useCallback, useRef, useState } from "react";
import { formatDuration } from "@/lib/format";

interface ComparePlayerProps {
  originalUrl: string;
  compressedUrl: string;
  durationSec: number;
  /** First frame of the source. Without it both players sit black until
   * played, which reads as broken rather than as not-yet-started. */
  posterUrl: string | null;
}

/** Where "jump to end" lands. Drift shows up in the last few seconds, and
 * seeking to the very last frame often just pauses on a still. */
const END_OFFSET_SEC = 8;

export function ComparePlayer({
  originalUrl,
  compressedUrl,
  durationSec,
  posterUrl,
}: ComparePlayerProps) {
  const originalRef = useRef<HTMLVideoElement>(null);
  const compressedRef = useRef<HTMLVideoElement>(null);
  const [linked, setLinked] = useState(true);
  const [currentTime, setCurrentTime] = useState(0);
  // Guards against the seek we trigger on one player echoing back into the other.
  const syncingRef = useRef(false);

  const bothPlayers = useCallback(
    () => [originalRef.current, compressedRef.current].filter(Boolean) as HTMLVideoElement[],
    [],
  );

  const seekBoth = useCallback(
    (time: number) => {
      syncingRef.current = true;
      bothPlayers().forEach((video) => {
        video.currentTime = time;
      });
      setCurrentTime(time);
      window.setTimeout(() => {
        syncingRef.current = false;
      }, 120);
    },
    [bothPlayers],
  );

  const handleTimeUpdate = useCallback(
    (source: "original" | "compressed") => {
      const leader = source === "original" ? originalRef.current : compressedRef.current;
      const follower = source === "original" ? compressedRef.current : originalRef.current;
      if (!leader) return;
      setCurrentTime(leader.currentTime);
      if (!linked || syncingRef.current || !follower) return;
      // Only correct when they have actually pulled apart, or the constant
      // nudging makes both players stutter.
      if (Math.abs(follower.currentTime - leader.currentTime) > 0.35) {
        follower.currentTime = leader.currentTime;
      }
    },
    [linked],
  );

  const playBoth = useCallback(() => {
    bothPlayers().forEach((video) => void video.play().catch(() => {}));
  }, [bothPlayers]);

  const pauseBoth = useCallback(() => {
    bothPlayers().forEach((video) => video.pause());
  }, [bothPlayers]);

  const jumpToEnd = useCallback(() => {
    const target = Math.max(0, durationSec - END_OFFSET_SEC);
    seekBoth(target);
    playBoth();
  }, [durationSec, seekBoth, playBoth]);

  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <figure className="space-y-2">
          <figcaption className="text-xs font-medium text-[var(--foreground-muted)]">
            Before
          </figcaption>
          <video
            ref={originalRef}
            src={originalUrl}
            poster={posterUrl ?? undefined}
            controls
            playsInline
            preload="metadata"
            onTimeUpdate={() => handleTimeUpdate("original")}
            onPlay={() => linked && void compressedRef.current?.play().catch(() => {})}
            onPause={() => linked && compressedRef.current?.pause()}
            className="w-full rounded-xl border border-[var(--border)] bg-black"
          />
        </figure>

        <figure className="space-y-2">
          <figcaption className="text-xs font-medium text-[var(--foreground-muted)]">
            After
          </figcaption>
          <video
            ref={compressedRef}
            src={compressedUrl}
            poster={posterUrl ?? undefined}
            controls
            playsInline
            preload="metadata"
            onTimeUpdate={() => handleTimeUpdate("compressed")}
            onPlay={() => linked && void originalRef.current?.play().catch(() => {})}
            onPause={() => linked && originalRef.current?.pause()}
            className="w-full rounded-xl border border-[var(--border)] bg-black"
          />
        </figure>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={jumpToEnd}
          className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm font-medium hover:border-[var(--accent)]"
        >
          Jump to the end
        </button>
        <button
          type="button"
          onClick={() => seekBoth(0)}
          className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm font-medium hover:border-[var(--accent)]"
        >
          Back to the start
        </button>
        <button
          type="button"
          onClick={playBoth}
          className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm font-medium hover:border-[var(--accent)]"
        >
          Play both
        </button>
        <button
          type="button"
          onClick={pauseBoth}
          className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm font-medium hover:border-[var(--accent)]"
        >
          Pause
        </button>

        <label className="ml-auto flex items-center gap-2 text-sm text-[var(--foreground-muted)]">
          <input
            type="checkbox"
            checked={linked}
            onChange={(event) => setLinked(event.target.checked)}
          />
          Keep both in step
        </label>
      </div>

      <p className="text-sm text-[var(--foreground-muted)]">
        <strong className="font-medium text-[var(--foreground)]">
          Worth checking the end.
        </strong>{" "}
        If sound and picture ever drift apart, it shows up at the end of a video rather than the
        start. Currently at {formatDuration(currentTime)}.
      </p>
    </div>
  );
}
