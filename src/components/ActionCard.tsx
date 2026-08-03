"use client";

import { useId } from "react";
import { TargetSizeField } from "./TargetSizeField";
import { formatBytes } from "@/lib/format";
import type { ResolvedPlan } from "@/lib/video/plan";
import { suggestUnitFix } from "@/lib/video/size-units";
import type { CompressionSettings, QualityLevel, SizeUnit } from "@/lib/video/types";

interface ActionCardProps {
  settings: CompressionSettings;
  onChange: (settings: CompressionSettings) => void;
  plan: ResolvedPlan | null;
  sourceBytes: number;
  jobCount: number;
  isRunning: boolean;
  onCompress: () => void;
  onUseOriginal: () => void;
}

/**
 * Everything needed to press Compress, in one card at the top of the screen.
 *
 * On a phone this is the whole job: name a size, press the button. The earlier
 * layout put the button below four panels of settings, so it was off-screen at
 * the moment the user wanted it. The trim and picture/sound controls still
 * exist, but they are refinements and belong under this, not above it.
 */

const QUALITY_LABELS: Record<QualityLevel, string> = {
  light: "Lightly — looks the same",
  balanced: "Balanced — about half the size",
  maximum: "As small as it goes",
};

export function ActionCard({
  settings,
  onChange,
  plan,
  sourceBytes,
  jobCount,
  isRunning,
  onCompress,
  onUseOriginal,
}: ActionCardProps) {
  const modeId = useId();
  const patch = (next: Partial<CompressionSettings>) => onChange({ ...settings, ...next });

  const handleSizeChange = (bytes: number | null, unit: SizeUnit) =>
    patch({ mode: "targetSize", targetSizeBytes: bytes, sizeUnit: unit });

  const canCompress = Boolean(plan?.possible && plan.canReduce && !plan.alreadyFitsTarget);

  const unitFix =
    settings.mode === "targetSize" && settings.targetSizeBytes != null
      ? suggestUnitFix(settings.targetSizeBytes, settings.sizeUnit, sourceBytes)
      : null;

  return (
    <section className="rounded-2xl border-2 border-[var(--accent)] bg-[color-mix(in_srgb,var(--accent)_5%,var(--surface))] p-4 sm:p-5">
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-0 flex-1">
          <label htmlFor={modeId} className="block text-sm font-semibold">
            How small does it need to be?
          </label>
          <p className="mt-0.5 text-xs text-[var(--foreground-muted)]">
            It&apos;s {formatBytes(sourceBytes)} now.
          </p>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-3">
        {settings.mode === "targetSize" ? (
          <TargetSizeField
            valueBytes={settings.targetSizeBytes}
            unit={settings.sizeUnit}
            onChange={handleSizeChange}
            disabled={isRunning}
          />
        ) : (
          <select
            aria-label="How hard to squeeze"
            value={settings.quality}
            disabled={isRunning}
            onChange={(event) => patch({ quality: event.target.value as QualityLevel })}
            className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-3 text-base font-medium disabled:opacity-50"
          >
            {(Object.keys(QUALITY_LABELS) as QualityLevel[]).map((level) => (
              <option key={level} value={level}>
                {QUALITY_LABELS[level]}
              </option>
            ))}
          </select>
        )}

        {/* The alternative to naming a size, folded in rather than given its
            own panel — most people will just type a number. */}
        <select
          id={modeId}
          aria-label="How to choose the size"
          value={settings.mode}
          disabled={isRunning}
          onChange={(event) =>
            patch({ mode: event.target.value as CompressionSettings["mode"] })
          }
          className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm disabled:opacity-50"
        >
          <option value="targetSize">Exact size</option>
          <option value="quality">No size in mind</option>
        </select>
      </div>

      {plan && !plan.possible && (
        <p className="mt-3 text-sm text-[var(--warning-fg)]">{plan.impossibleReason}</p>
      )}

      {plan?.alreadyFitsTarget && unitFix && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--warning-border)] bg-[var(--warning-bg)] px-3 py-2">
          <p className="text-sm text-[var(--warning-fg)]">
            <span className="font-semibold">That&apos;s bigger than the video already is.</span>{" "}
            Did you mean {formatBytes(unitFix.bytes)} instead of MB?
          </p>
          <button
            type="button"
            onClick={() => handleSizeChange(unitFix.bytes, unitFix.unit)}
            className="rounded-xl bg-[var(--accent)] px-5 py-3 text-sm font-semibold text-[var(--accent-foreground)] hover:opacity-90"
          >
            Use KB instead
          </button>
        </div>
      )}

      {plan?.alreadyFitsTarget && !unitFix && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm">
            <span className="font-semibold">Already small enough.</span>{" "}
            <span className="text-[var(--foreground-muted)]">
              Compressing again would only cost quality.
            </span>
          </p>
          <button
            type="button"
            onClick={onUseOriginal}
            className="rounded-xl bg-[var(--accent)] px-5 py-3 text-sm font-semibold text-[var(--accent-foreground)] hover:opacity-90"
          >
            Use it as it is
          </button>
        </div>
      )}

      {plan?.possible && !plan.alreadyFitsTarget && !plan.canReduce && (
        <p
          data-testid="no-reduction"
          className="mt-3 text-sm text-[var(--warning-fg)]"
        >
          These settings wouldn&apos;t make this any smaller. Trimming it, or a smaller picture,
          is what will help.
        </p>
      )}

      {canCompress && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <p data-testid="size-estimate" className="text-sm">
            <span className="text-[var(--foreground-muted)]">Should come out around </span>
            <span className="font-semibold">{formatBytes(plan!.estimatedSizeBytes)}</span>
            {plan!.height > 0 && (
              <span className="text-[var(--foreground-muted)]"> at {plan!.height}p</span>
            )}
          </p>
          <button
            type="button"
            onClick={onCompress}
            disabled={isRunning}
            className="w-full rounded-xl bg-[var(--accent)] px-6 py-3.5 text-base font-semibold text-[var(--accent-foreground)] hover:opacity-90 disabled:opacity-50 sm:w-auto"
          >
            {jobCount > 1 ? `Compress all ${jobCount}` : "Compress"}
          </button>
        </div>
      )}
    </section>
  );
}
