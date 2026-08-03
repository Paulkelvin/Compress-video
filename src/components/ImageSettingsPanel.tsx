"use client";

import { useId } from "react";
import type { ImageFormat, ImageMeta, ImageSettings, MaxDimension } from "@/lib/image/types";

interface ImageSettingsPanelProps {
  meta: ImageMeta;
  settings: ImageSettings;
  onChange: (settings: ImageSettings) => void;
  disabled?: boolean;
}

const MAX_DIMENSION_OPTIONS: Array<{ value: MaxDimension; label: string }> = [
  { value: "original", label: "Keep original" },
  { value: 2560, label: "2560px — large screens" },
  { value: 1920, label: "1920px — full screen" },
  { value: 1280, label: "1280px — web page" },
  { value: 800, label: "800px — small on a page" },
];

const FORMAT_OPTIONS: Array<{ value: ImageFormat; label: string }> = [
  { value: "keep", label: "Keep original" },
  { value: "jpeg", label: "JPEG" },
  { value: "webp", label: "WebP" },
  { value: "avif", label: "AVIF" },
  { value: "png", label: "PNG" },
];

/** Beyond roughly this, an image is far larger than anywhere it will be shown. */
const OVERSIZED_EDGE = 2600;

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5">
      <h3 className="text-sm font-semibold">{title}</h3>
      <div className="mt-3">{children}</div>
    </section>
  );
}

export function ImageSettingsPanel({
  meta,
  settings,
  onChange,
  disabled,
}: ImageSettingsPanelProps) {
  const patch = (next: Partial<ImageSettings>) => onChange({ ...settings, ...next });
  const dimensionId = useId();
  const formatId = useId();

  const longestEdge = Math.max(meta.width, meta.height);
  const oversized = longestEdge > OVERSIZED_EDGE && settings.maxDimension === "original";

  return (
    <div className="space-y-4">
      <Card title="Picture size">
        {/* Resizing beats any codec setting, the same way trimming did for
            video, so it is suggested rather than buried. */}
        {oversized && (
          <p className="mb-3 rounded-xl border border-[var(--warning-border)] bg-[var(--warning-bg)] px-3 py-2 text-sm text-[var(--warning-fg)]">
            This is {longestEdge}px along its longest edge — far bigger than most screens ever
            show. Making it smaller saves more than any quality setting will.
          </p>
        )}
        <label htmlFor={dimensionId} className="block text-xs text-[var(--foreground-muted)]">
          Longest edge
        </label>
        <select
          id={dimensionId}
          value={String(settings.maxDimension)}
          disabled={disabled}
          onChange={(event) => {
            const raw = event.target.value;
            patch({ maxDimension: raw === "original" ? "original" : (Number(raw) as MaxDimension) });
          }}
          className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm disabled:opacity-50"
        >
          {MAX_DIMENSION_OPTIONS.map((option) => (
            <option key={String(option.value)} value={String(option.value)}>
              {option.label}
            </option>
          ))}
        </select>
      </Card>

      <Card title="Format">
        <p className="mb-2 text-sm text-[var(--foreground-muted)]">{meta.recommendationReason}</p>
        <label htmlFor={formatId} className="block text-xs text-[var(--foreground-muted)]">
          Save as
        </label>
        <select
          id={formatId}
          value={settings.format}
          disabled={disabled}
          onChange={(event) => patch({ format: event.target.value as ImageFormat })}
          className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm disabled:opacity-50"
        >
          {FORMAT_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
              {option.value === meta.recommendedFormat ? " — recommended" : ""}
            </option>
          ))}
        </select>
      </Card>

      <details className="rounded-2xl border border-[var(--border)] bg-[var(--surface)]">
        <summary className="cursor-pointer px-4 py-3 text-sm font-semibold sm:px-5">
          Advanced
        </summary>
        <div className="space-y-4 border-t border-[var(--border)] px-4 py-4 sm:px-5">
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={settings.advancedEnabled}
              disabled={disabled}
              onChange={(event) => patch({ advancedEnabled: event.target.checked })}
            />
            Use these settings
          </label>

          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              checked={settings.advanced.stripMetadata}
              disabled={disabled || !settings.advancedEnabled}
              onChange={(event) =>
                patch({ advanced: { ...settings.advanced, stripMetadata: event.target.checked } })
              }
            />
            <span>
              Remove the extra information
              <span className="block text-xs text-[var(--foreground-muted)]">
                Saves a few KB, but drops the date, location and the colour profile. Without the
                profile, colours from newer phones can look duller.
              </span>
            </span>
          </label>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-xs text-[var(--foreground-muted)]">
                Colour detail (JPEG)
              </label>
              <select
                value={settings.advanced.chromaSubsample}
                disabled={disabled || !settings.advancedEnabled}
                onChange={(event) =>
                  patch({
                    advanced: {
                      ...settings.advanced,
                      chromaSubsample: Number(event.target.value),
                    },
                  })
                }
                className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm disabled:opacity-50"
              >
                <option value={2}>Standard (4:2:0)</option>
                <option value={1}>Full colour (4:4:4) — better for text</option>
              </select>
            </div>

            <div>
              <label className="block text-xs text-[var(--foreground-muted)]">
                AVIF effort ({settings.advanced.avifSpeed}) — lower is slower and smaller
              </label>
              <input
                type="range"
                min={0}
                max={10}
                step={1}
                value={settings.advanced.avifSpeed}
                disabled={disabled || !settings.advancedEnabled}
                onChange={(event) =>
                  patch({
                    advanced: { ...settings.advanced, avifSpeed: Number(event.target.value) },
                  })
                }
                className="mt-2 w-full disabled:opacity-50"
              />
            </div>
          </div>
        </div>
      </details>
    </div>
  );
}
