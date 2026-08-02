"use client";

import { useId } from "react";
import { DESTINATION_PRESETS } from "@/lib/video/presets";
import { TrimControl } from "./TrimControl";
import type {
  AudioMode,
  CompressionSettings,
  FpsOption,
  QualityLevel,
  ResolutionOption,
  VideoCodec,
  VideoMeta,
} from "@/lib/video/types";

interface SettingsPanelProps {
  meta: VideoMeta;
  settings: CompressionSettings;
  onChange: (settings: CompressionSettings) => void;
  disabled?: boolean;
}

const QUALITY_OPTIONS: Array<{ value: QualityLevel; label: string; blurb: string }> = [
  { value: "light", label: "Light", blurb: "Looks the same, a bit smaller" },
  { value: "balanced", label: "Balanced", blurb: "About half the size, hard to tell the difference" },
  { value: "maximum", label: "Maximum", blurb: "As small as it goes, some softness" },
];

const RESOLUTION_OPTIONS: Array<{ value: ResolutionOption; label: string }> = [
  { value: "original", label: "Keep original" },
  { value: "1080p", label: "1080p" },
  { value: "720p", label: "720p" },
  { value: "480p", label: "480p" },
];

const FPS_OPTIONS: Array<{ value: FpsOption; label: string }> = [
  { value: "original", label: "Keep original" },
  { value: 30, label: "30 per second" },
  { value: 24, label: "24 per second" },
];

const AUDIO_OPTIONS: Array<{ value: AudioMode; label: string }> = [
  { value: "keep", label: "Keep as it is" },
  { value: "reduce", label: "Lower the sound quality" },
  { value: "remove", label: "Remove the sound" },
];

const CODEC_OPTIONS: Array<{ value: VideoCodec; label: string }> = [
  { value: "h264", label: "H.264 (works everywhere)" },
  { value: "h265", label: "H.265 / HEVC (smaller, less compatible)" },
  { value: "vp9", label: "VP9 (WebM output)" },
];

const PRESET_SPEEDS = ["ultrafast", "superfast", "veryfast", "faster", "fast", "medium", "slow"];

function SectionCard({
  title,
  hint,
  active,
  children,
}: {
  title: string;
  hint?: string;
  active?: boolean;
  children: React.ReactNode;
}) {
  return (
    <section
      className={[
        "rounded-2xl border p-4 sm:p-5 transition-colors",
        active
          ? "border-[var(--accent)] bg-[color-mix(in_srgb,var(--accent)_5%,var(--surface))]"
          : "border-[var(--border)] bg-[var(--surface)]",
      ].join(" ")}
    >
      <h3 className="text-sm font-semibold">{title}</h3>
      {hint && <p className="mt-0.5 text-xs text-[var(--foreground-muted)]">{hint}</p>}
      <div className="mt-3">{children}</div>
    </section>
  );
}

function Select<T extends string | number>({
  label,
  value,
  options,
  onChange,
  disabled,
}: {
  label: string;
  value: T;
  options: Array<{ value: T; label: string }>;
  onChange: (value: T) => void;
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="block text-xs text-[var(--foreground-muted)]">
        {label}
      </label>
      <select
        id={id}
        value={String(value)}
        disabled={disabled}
        onChange={(event) => {
          const next = options.find((option) => String(option.value) === event.target.value);
          if (next) onChange(next.value);
        }}
        className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm disabled:opacity-50"
      >
        {options.map((option) => (
          <option key={String(option.value)} value={String(option.value)}>
            {option.label}
          </option>
        ))}
      </select>
    </div>
  );
}

export function SettingsPanel({ meta, settings, onChange, disabled }: SettingsPanelProps) {
  const patch = (next: Partial<CompressionSettings>) => onChange({ ...settings, ...next });
  const targetSizeId = useId();
  const crfId = useId();

  return (
    <div className="space-y-4">
      {/* Way 1 — destination presets, the most prominent path. */}
      <SectionCard
        title="Where are you sending it?"
        hint="Pick one and we'll size it to fit."
        active={settings.mode === "preset"}
      >
        <div className="grid grid-cols-2 lg:grid-cols-3 gap-2">
          {DESTINATION_PRESETS.map((preset) => {
            const isActive = settings.mode === "preset" && settings.presetId === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                disabled={disabled}
                aria-pressed={isActive}
                onClick={() => patch({ mode: "preset", presetId: preset.id })}
                className={[
                  "rounded-xl border px-3 py-3 text-left transition-colors disabled:opacity-50",
                  isActive
                    ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-foreground)]"
                    : "border-[var(--border)] bg-[var(--surface)] hover:border-[var(--accent)]",
                ].join(" ")}
              >
                <span className="block text-sm font-semibold">{preset.label}</span>
                <span
                  className={[
                    "mt-0.5 block text-xs",
                    isActive ? "opacity-90" : "text-[var(--foreground-muted)]",
                  ].join(" ")}
                >
                  {preset.description}
                </span>
              </button>
            );
          })}
        </div>
      </SectionCard>

      <div className="grid gap-4 md:grid-cols-2">
        {/* Way 2 — an exact size in MB. */}
        <SectionCard
          title="Or aim for an exact size"
          hint="We'll land just under it."
          active={settings.mode === "targetSize"}
        >
          <label htmlFor={targetSizeId} className="sr-only">
            Target size in megabytes
          </label>
          <div className="flex items-center gap-2">
            <input
              id={targetSizeId}
              type="number"
              inputMode="decimal"
              min={1}
              step={1}
              disabled={disabled}
              value={settings.targetSizeMB ?? ""}
              placeholder="25"
              onChange={(event) => {
                const raw = event.target.value;
                const parsed = raw === "" ? null : Number(raw);
                patch({
                  mode: "targetSize",
                  targetSizeMB: parsed != null && Number.isFinite(parsed) ? parsed : null,
                });
              }}
              onFocus={() => patch({ mode: "targetSize" })}
              className="w-28 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm disabled:opacity-50"
            />
            <span className="text-sm text-[var(--foreground-muted)]">MB</span>
          </div>
        </SectionCard>

        {/* Way 3 — plain quality choice. */}
        <SectionCard
          title="Or just pick a quality"
          hint="Fastest option — no exact size."
          active={settings.mode === "quality"}
        >
          <div className="space-y-2">
            {QUALITY_OPTIONS.map((option) => {
              const isActive = settings.mode === "quality" && settings.quality === option.value;
              return (
                <button
                  key={option.value}
                  type="button"
                  disabled={disabled}
                  aria-pressed={isActive}
                  onClick={() => patch({ mode: "quality", quality: option.value })}
                  className={[
                    "w-full rounded-xl border px-3 py-2 text-left transition-colors disabled:opacity-50",
                    isActive
                      ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-foreground)]"
                      : "border-[var(--border)] bg-[var(--surface)] hover:border-[var(--accent)]",
                  ].join(" ")}
                >
                  <span className="block text-sm font-medium">{option.label}</span>
                  <span
                    className={[
                      "block text-xs",
                      isActive ? "opacity-90" : "text-[var(--foreground-muted)]",
                    ].join(" ")}
                  >
                    {option.blurb}
                  </span>
                </button>
              );
            })}
          </div>
        </SectionCard>
      </div>

      <SectionCard title="Trim">
        <TrimControl
          durationSec={meta.durationSec}
          value={settings.trim}
          onChange={(trim) => patch({ trim })}
        />
      </SectionCard>

      <SectionCard title="Picture and sound">
        <div className="grid gap-3 sm:grid-cols-3">
          <Select
            label="Picture size"
            value={settings.resolution}
            options={RESOLUTION_OPTIONS}
            disabled={disabled}
            onChange={(resolution) => patch({ resolution })}
          />
          <Select
            label="Frames per second"
            value={settings.fps}
            options={FPS_OPTIONS}
            disabled={disabled}
            onChange={(fps) => patch({ fps })}
          />
          <Select
            label="Sound"
            value={settings.audioMode}
            options={AUDIO_OPTIONS}
            disabled={disabled || !meta.hasAudio}
            onChange={(audioMode) => patch({ audioMode })}
          />
        </div>
      </SectionCard>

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
            Use these settings instead of the ones above
          </label>

          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label htmlFor={crfId} className="block text-xs text-[var(--foreground-muted)]">
                CRF ({settings.advanced.crf}) — lower is better quality
              </label>
              <input
                id={crfId}
                type="range"
                min={14}
                max={36}
                step={1}
                value={settings.advanced.crf}
                disabled={disabled || !settings.advancedEnabled}
                onChange={(event) =>
                  patch({ advanced: { ...settings.advanced, crf: Number(event.target.value) } })
                }
                className="mt-2 w-full disabled:opacity-50"
              />
            </div>

            <Select
              label="Codec"
              value={settings.advanced.codec}
              options={CODEC_OPTIONS}
              disabled={disabled || !settings.advancedEnabled}
              onChange={(codec) => patch({ advanced: { ...settings.advanced, codec } })}
            />

            <Select
              label="Encoder speed"
              value={settings.advanced.presetSpeed}
              options={PRESET_SPEEDS.map((speed) => ({ value: speed, label: speed }))}
              disabled={disabled || !settings.advancedEnabled}
              onChange={(presetSpeed) => patch({ advanced: { ...settings.advanced, presetSpeed } })}
            />
          </div>

          <p className="text-xs text-[var(--foreground-muted)]">
            Slower encoder speeds produce smaller files at the same quality, but take longer.
            CRF only applies when aiming for a quality level rather than an exact size.
          </p>
        </div>
      </details>
    </div>
  );
}
