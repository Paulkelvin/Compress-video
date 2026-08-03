"use client";

import { useCallback, useEffect, useRef, useState } from "react";

interface PixelPeepProps {
  originalUrl: string;
  compressedUrl: string;
  width: number;
  height: number;
}

/**
 * A split view over the before and after images, with a draggable divider and
 * the ability to zoom in and pan around.
 *
 * This is the part that makes the claim checkable. With video you have to take
 * "looks the same" on trust; with a still image the user can go to 100% and
 * look at the actual pixels. Being able to look closely and find nothing is
 * what turns the claim into something they've verified themselves.
 */

const ZOOM_STEPS = [1, 2, 4, 8];

export function PixelPeep({ originalUrl, compressedUrl, width, height }: PixelPeepProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [split, setSplit] = useState(50);
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });

  const draggingSplit = useRef(false);
  const panning = useRef<{ x: number; y: number; startX: number; startY: number } | null>(null);

  const updateSplitFromClientX = useCallback((clientX: number) => {
    const box = containerRef.current?.getBoundingClientRect();
    if (!box || box.width === 0) return;
    const ratio = ((clientX - box.left) / box.width) * 100;
    setSplit(Math.max(0, Math.min(100, ratio)));
  }, []);

  // Dragging continues outside the element, so the listeners live on the window
  // and are cleaned up when the gesture ends.
  useEffect(() => {
    const onMove = (event: PointerEvent) => {
      if (draggingSplit.current) {
        updateSplitFromClientX(event.clientX);
        return;
      }
      if (panning.current) {
        setOffset({
          x: panning.current.startX + (event.clientX - panning.current.x),
          y: panning.current.startY + (event.clientY - panning.current.y),
        });
      }
    };
    const onUp = () => {
      draggingSplit.current = false;
      panning.current = null;
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
  }, [updateSplitFromClientX]);

  const changeZoom = (next: number) => {
    setZoom(next);
    // Recentring on zoom change avoids ending up parked outside the picture.
    if (next === 1) setOffset({ x: 0, y: 0 });
  };

  const aspect = width > 0 && height > 0 ? `${width} / ${height}` : "4 / 3";
  const imageStyle: React.CSSProperties = {
    transform: `translate(${offset.x}px, ${offset.y}px) scale(${zoom})`,
    transformOrigin: "center center",
    // Nearest-neighbour above 1x, so what's on screen is the real pixels
    // rather than the browser's smoothing of them.
    imageRendering: zoom > 1 ? "pixelated" : "auto",
  };

  return (
    <div className="space-y-3">
      <div
        ref={containerRef}
        className="relative w-full select-none overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface-muted)]"
        style={{ aspectRatio: aspect, touchAction: zoom > 1 ? "none" : "pan-y" }}
        onPointerDown={(event) => {
          if (zoom > 1) {
            panning.current = {
              x: event.clientX,
              y: event.clientY,
              startX: offset.x,
              startY: offset.y,
            };
          } else {
            draggingSplit.current = true;
            updateSplitFromClientX(event.clientX);
          }
        }}
      >
        {/* After fills the frame; before is clipped to the left of the divider. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={compressedUrl}
          alt="After compressing"
          draggable={false}
          className="absolute inset-0 h-full w-full object-contain"
          style={imageStyle}
        />
        <div
          className="absolute inset-0 overflow-hidden"
          style={{ clipPath: `inset(0 ${100 - split}% 0 0)` }}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={originalUrl}
            alt="Before compressing"
            draggable={false}
            className="absolute inset-0 h-full w-full object-contain"
            style={imageStyle}
          />
        </div>

        <div
          className="absolute inset-y-0 w-0.5 bg-white shadow-[0_0_0_1px_rgba(0,0,0,0.4)]"
          style={{ left: `${split}%` }}
        />

        <div className="pointer-events-none absolute left-2 top-2 rounded bg-black/60 px-2 py-0.5 text-xs font-medium text-white">
          Before
        </div>
        <div className="pointer-events-none absolute right-2 top-2 rounded bg-black/60 px-2 py-0.5 text-xs font-medium text-white">
          After
        </div>
      </div>

      {/* A real slider rather than only a drag handle, so it can be moved with
          the keyboard and read by a screen reader. */}
      <label className="block">
        <span className="sr-only">Move the before and after divider</span>
        <input
          type="range"
          min={0}
          max={100}
          step={0.5}
          value={split}
          onChange={(event) => setSplit(Number(event.target.value))}
          className="w-full"
          aria-label="Before and after divider position"
        />
      </label>

      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-[var(--foreground-muted)]">Zoom</span>
        {ZOOM_STEPS.map((step) => (
          <button
            key={step}
            type="button"
            aria-pressed={zoom === step}
            onClick={() => changeZoom(step)}
            className={[
              "rounded-lg border px-3 py-1.5 text-sm font-medium",
              zoom === step
                ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-foreground)]"
                : "border-[var(--border)] bg-[var(--surface)] hover:border-[var(--accent)]",
            ].join(" ")}
          >
            {step}×
          </button>
        ))}
        {zoom > 1 && (
          <span className="text-xs text-[var(--foreground-muted)]">Drag the picture to move around</span>
        )}
      </div>

      <p className="text-sm text-[var(--foreground-muted)]">
        Drag the divider across, then zoom in and look closely. If you can&apos;t tell which side is
        which, nothing worth keeping was lost.
      </p>
    </div>
  );
}
