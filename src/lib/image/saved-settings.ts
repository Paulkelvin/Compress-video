import { preferredUnit } from "@/lib/video/size-units";
import { defaultImageTargetBytes } from "./plan";
import type { ImageSettings } from "./types";

/**
 * Image settings are remembered separately from video ones. A target that
 * suits a photo has nothing to do with one that suits a video, and sharing a
 * single number between them would make both wrong.
 */

const STORAGE_KEY = "shrink-a-video.image-settings.v1";

export const BASE_IMAGE_SETTINGS: ImageSettings = {
  mode: "targetSize",
  fidelity: "looksIdentical",
  targetSizeBytes: null,
  sizeUnit: "KB",
  quality: "balanced",
  format: "keep",
  maxDimension: "original",
  advancedEnabled: false,
  advanced: { stripMetadata: false, chromaSubsample: 2, avifSpeed: 6 },
};

export function loadSavedImageSettings(): Partial<ImageSettings> | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ImageSettings>;
    return typeof parsed === "object" && parsed !== null ? parsed : null;
  } catch {
    return null;
  }
}

export function saveImageSettings(settings: ImageSettings): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Remembering is a convenience, never a requirement.
  }
}

export function imageSettingsForFile(
  saved: Partial<ImageSettings> | null,
  sourceBytes: number,
): ImageSettings {
  const merged: ImageSettings = {
    ...BASE_IMAGE_SETTINGS,
    ...saved,
    advanced: { ...BASE_IMAGE_SETTINGS.advanced, ...(saved?.advanced ?? {}) },
  };

  const remembered = merged.targetSizeBytes;
  const usable = remembered != null && remembered > 0 && remembered < sourceBytes;
  const targetSizeBytes = usable ? remembered : defaultImageTargetBytes(sourceBytes);

  return {
    ...merged,
    targetSizeBytes,
    sizeUnit: usable ? merged.sizeUnit : preferredUnit(targetSizeBytes),
  };
}
