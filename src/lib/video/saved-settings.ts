import { defaultTargetSizeBytes } from "./plan";
import { preferredUnit } from "./size-units";
import type { CompressionSettings } from "./types";

/**
 * Remembers how the last video was compressed. Someone sending five clips to
 * the same place shouldn't have to type the same number five times.
 *
 * Trim is deliberately not remembered — it only means something for the video
 * it was set on.
 */

const STORAGE_KEY = "shrink-a-video.settings.v1";

export const BASE_SETTINGS: CompressionSettings = {
  mode: "targetSize",
  speed: "fast",
  targetSizeBytes: null,
  sizeUnit: "MB",
  quality: "balanced",
  resolution: "auto",
  fps: "original",
  audioMode: "keep",
  trim: null,
  advancedEnabled: false,
  advanced: { crf: 23, codec: "h264", presetSpeed: "veryfast" },
};

type StoredSettings = Omit<CompressionSettings, "trim">;

export function loadSavedSettings(): Partial<StoredSettings> | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredSettings>;
    return typeof parsed === "object" && parsed !== null ? parsed : null;
  } catch {
    // Corrupt or unavailable storage is not worth surfacing; defaults are fine.
    return null;
  }
}

export function saveSettings(settings: CompressionSettings): void {
  if (typeof window === "undefined") return;
  try {
    const { trim: _trim, ...rest } = settings;
    void _trim;
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(rest));
  } catch {
    // Private browsing, quota, or storage disabled — remembering is a
    // convenience, never a requirement.
  }
}

/**
 * Settings to start a newly added file with: what was used last time, except
 * that a remembered target bigger than this file would be pointless, so that
 * falls back to a sensible fraction of the actual size.
 */
export function settingsForFile(
  saved: Partial<StoredSettings> | null,
  sourceBytes: number,
): CompressionSettings {
  const merged: CompressionSettings = {
    ...BASE_SETTINGS,
    ...saved,
    advanced: { ...BASE_SETTINGS.advanced, ...(saved?.advanced ?? {}) },
    trim: null,
  };

  const remembered = merged.targetSizeBytes;
  const usable = remembered != null && remembered > 0 && remembered < sourceBytes;
  const targetSizeBytes = usable ? remembered : defaultTargetSizeBytes(sourceBytes);

  return {
    ...merged,
    targetSizeBytes,
    sizeUnit: usable ? merged.sizeUnit : preferredUnit(targetSizeBytes),
  };
}
