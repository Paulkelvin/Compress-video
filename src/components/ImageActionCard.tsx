"use client";

import { useId } from "react";
import { TargetSizeField } from "./TargetSizeField";
import { formatBytes } from "@/lib/format";
import type { ResolvedImagePlan } from "@/lib/image/plan";
import type { ImageMeta, ImageQuality, ImageSettings } from "@/lib/image/types";
import { suggestUnitFix } from "@/lib/video/size-units";
import type { SizeUnit } from "@/lib/video/types";

interface ImageActionCardProps {
  meta: ImageMeta;
  settings: ImageSettings;
  onChange: (settings: ImageSettings) => void;
  plan: ResolvedImagePlan | null;
  jobCount: number;
  isRunning: boolean;
  onCompress: () => void;
  onUseOriginal: () => void;
}

const QUALITY_LABELS: Record<ImageQuality, string> = {
  light: "Lightly — looks the same",
  balanced: "Balanced — about half the size",
  maximum: "As small as it goes",
};

export function ImageActionCard({
  meta,
  settings,
  onChange,
  plan,
  jobCount,
  isRunning,
  onCompress,
  onUseOriginal,
}: ImageActionCardProps) {
  const modeId = useId();
  const fidelityId = useId();
  const patch = (next: Partial<ImageSettings>) => onChange({ ...settings, ...next });

  const handleSizeChange = (bytes: number | null, unit: SizeUnit) =>
    patch({ mode: "targetSize", targetSizeBytes: bytes, sizeUnit: unit });

  const canCompress = Boolean(plan?.possible && plan.canReduce && !plan.alreadyFitsTarget);

  const unitFix =
    settings.mode === "targetSize" && settings.targetSizeBytes != null
      ? suggestUnitFix(settings.targetSizeBytes, settings.sizeUnit, meta.sizeBytes)
      : null;

  // PNG has no quality dial here — oxipng only re-packs, it never
  // re-quantises — so it can never be aimed at a size. Changing fidelity
  // does nothing about that; changing the format is the actual fix.
  const pngBlocksTarget =
    settings.mode === "targetSize" && !plan?.possible && plan?.format === "png";

  return (
    <section className="rounded-2xl border-2 border-[var(--accent)] bg-[color-mix(in_srgb,var(--accent)_5%,var(--surface))] p-4 sm:p-5">
      <div>
        <h2 className="text-sm font-semibold">How small does it need to be?</h2>
        <p className="mt-0.5 text-xs text-[var(--foreground-muted)]">
          It&apos;s {formatBytes(meta.sizeBytes)} now, {meta.width}×{meta.height}.
        </p>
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
            onChange={(event) => patch({ quality: event.target.value as ImageQuality })}
            className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-3 text-base font-medium disabled:opacity-50"
          >
            {(Object.keys(QUALITY_LABELS) as ImageQuality[]).map((level) => (
              <option key={level} value={level}>
                {QUALITY_LABELS[level]}
              </option>
            ))}
          </select>
        )}

        <select
          id={modeId}
          aria-label="How to choose the size"
          value={settings.mode}
          disabled={isRunning}
          onChange={(event) => patch({ mode: event.target.value as ImageSettings["mode"] })}
          className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm disabled:opacity-50"
        >
          <option value="targetSize">Exact size</option>
          <option value="quality">No size in mind</option>
        </select>
      </div>

      {/*
        The distinction that decides most of the outcome. "Looking identical" is
        what people mean by "no quality loss" and gets 50-80%; byte-identical is
        real but only gets 5-25%, so it is offered rather than assumed.
      */}
      <div className="mt-3">
        <label htmlFor={fidelityId} className="block text-xs text-[var(--foreground-muted)]">
          How faithful
        </label>
        <select
          id={fidelityId}
          value={settings.fidelity}
          disabled={isRunning}
          onChange={(event) =>
            patch({ fidelity: event.target.value as ImageSettings["fidelity"] })
          }
          className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm disabled:opacity-50 sm:w-auto"
        >
          <option value="looksIdentical">Keep it looking identical</option>
          <option value="identical">Exactly the same pixels (smaller savings)</option>
        </select>
      </div>

      {plan && !plan.possible && pngBlocksTarget && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--warning-border)] bg-[var(--warning-bg)] px-3 py-2">
          <p className="text-sm text-[var(--warning-fg)]">
            <span className="font-semibold">PNG can&apos;t be aimed at a size.</span> It only gets
            losslessly re-packed, whatever that comes to — {meta.recommendedFormat.toUpperCase()}{" "}
            has a quality dial that can.
          </p>
          <button
            type="button"
            onClick={() => patch({ format: meta.recommendedFormat })}
            className="rounded-xl bg-[var(--accent)] px-5 py-3 text-sm font-semibold text-[var(--accent-foreground)] hover:opacity-90"
          >
            Switch to {meta.recommendedFormat.toUpperCase()}
          </button>
        </div>
      )}

      {plan && !plan.possible && !pngBlocksTarget && (
        <p className="mt-3 text-sm text-[var(--warning-fg)]">{plan.impossibleReason}</p>
      )}

      {plan?.alreadyFitsTarget && unitFix && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--warning-border)] bg-[var(--warning-bg)] px-3 py-2">
          <p className="text-sm text-[var(--warning-fg)]">
            <span className="font-semibold">That&apos;s bigger than the picture already is.</span>{" "}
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
        <p data-testid="no-reduction" className="mt-3 text-sm text-[var(--warning-fg)]">
          These settings wouldn&apos;t make this any smaller. A smaller picture size is what will
          help.
        </p>
      )}

      {canCompress && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          {/*
            In target-size mode the encoder searches for the quality that lands
            just under the number asked for, so the target is a better forecast
            than any formula. Only the quality modes need an estimate.
          */}
          <p data-testid="size-estimate" className="text-sm">
            <span className="text-[var(--foreground-muted)]">
              {plan!.targetSizeBytes != null ? "Aiming just under " : "Should come out around "}
            </span>
            <span className="font-semibold">
              {formatBytes(plan!.targetSizeBytes ?? plan!.estimatedSizeBytes)}
            </span>
            <span className="text-[var(--foreground-muted)]">
              {" "}
              as {plan!.format.toUpperCase()}
            </span>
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
