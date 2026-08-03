"use client";

import { useId, useState } from "react";
import { bytesToUnit, formatInUnit, preferredUnit, unitToBytes } from "@/lib/video/size-units";
import type { SizeUnit } from "@/lib/video/types";

interface TargetSizeFieldProps {
  valueBytes: number | null;
  unit: SizeUnit;
  onChange: (bytes: number | null, unit: SizeUnit) => void;
  disabled?: boolean;
}

/**
 * The main control: how small does this need to be. The number is held as a
 * string while the field has focus so that clearing it, or typing "1" on the
 * way to "16", doesn't get rewritten under the user's cursor.
 */
export function TargetSizeField({ valueBytes, unit, onChange, disabled }: TargetSizeFieldProps) {
  const id = useId();
  const [draft, setDraft] = useState<string>(() =>
    valueBytes == null ? "" : formatInUnit(valueBytes, unit),
  );
  const [isEditing, setIsEditing] = useState(false);

  // Adjust during render rather than in an effect: this is the "derive state
  // from props" case, and doing it in an effect would paint the stale number
  // for a frame first.
  const externalKey = `${valueBytes ?? ""}|${unit}`;
  const [lastExternalKey, setLastExternalKey] = useState(externalKey);
  if (!isEditing && externalKey !== lastExternalKey) {
    setLastExternalKey(externalKey);
    setDraft(valueBytes == null ? "" : formatInUnit(valueBytes, unit));
  }

  const commit = (raw: string, nextUnit: SizeUnit) => {
    const parsed = Number(raw);
    if (raw.trim() === "" || !Number.isFinite(parsed) || parsed <= 0) {
      onChange(null, nextUnit);
      return;
    }
    onChange(unitToBytes(parsed, nextUnit), nextUnit);
  };

  const switchUnit = (nextUnit: SizeUnit) => {
    if (nextUnit === unit) return;
    // Keep the same real size when the unit changes, so "1024 KB" becomes
    // "1 MB" rather than "1024 MB".
    if (valueBytes == null) {
      onChange(null, nextUnit);
      setDraft("");
      return;
    }
    onChange(valueBytes, nextUnit);
    setDraft(formatInUnit(valueBytes, nextUnit));
  };

  return (
    <div className="flex flex-wrap items-center gap-2">
      <label htmlFor={id} className="sr-only">
        Size you need, in {unit === "KB" ? "kilobytes" : "megabytes"}
      </label>
      <input
        id={id}
        type="number"
        inputMode="decimal"
        min={0}
        step="any"
        disabled={disabled}
        value={draft}
        onFocus={() => setIsEditing(true)}
        onBlur={() => setIsEditing(false)}
        onChange={(event) => {
          setDraft(event.target.value);
          commit(event.target.value, unit);
        }}
        className="w-32 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-3 text-2xl font-semibold tabular-nums disabled:opacity-50"
      />

      <div
        role="group"
        aria-label="Size unit"
        className="inline-flex overflow-hidden rounded-xl border border-[var(--border)]"
      >
        {(["KB", "MB"] as const).map((option) => (
          <button
            key={option}
            type="button"
            disabled={disabled}
            aria-pressed={unit === option}
            onClick={() => switchUnit(option)}
            className={[
              "px-3 py-3 text-sm font-semibold transition-colors disabled:opacity-50",
              unit === option
                ? "bg-[var(--accent)] text-[var(--accent-foreground)]"
                : "bg-[var(--surface)] hover:bg-[var(--surface-muted)]",
            ].join(" ")}
          >
            {option}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Picks the unit that shows a target most legibly. */
export function unitForTarget(bytes: number | null): SizeUnit {
  return bytes == null ? "MB" : preferredUnit(bytes);
}

export { bytesToUnit };
