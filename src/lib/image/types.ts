import type { SizeUnit } from "@/lib/video/types";

export type ImageFormat = "keep" | "jpeg" | "webp" | "avif" | "png";
export type ImageQuality = "light" | "balanced" | "maximum";
export type ImageMode = "targetSize" | "quality";
export type MaxDimension = "original" | 2560 | 1920 | 1280 | 800;

/**
 * "Without losing quality" means two different things, and the difference is
 * worth 50 percentage points of file size:
 *
 * - `identical` reproduces every pixel byte for byte. Real, but only gets
 *   5-25% off.
 * - `looksIdentical` is mathematically different and visually indistinguishable
 *   at 100% zoom. Gets 50-80%, and is what people actually mean.
 */
export type FidelityMode = "looksIdentical" | "identical";

export interface ImageAdvancedSettings {
  /** Drop EXIF, colour profile and the rest to save a few KB. */
  stripMetadata: boolean;
  /** JPEG chroma subsampling: 1 keeps full colour resolution (4:4:4), 2 is standard 4:2:0. */
  chromaSubsample: number;
  /** AVIF effort, 0 slowest to 10 fastest. */
  avifSpeed: number;
}

export interface ImageSettings {
  mode: ImageMode;
  fidelity: FidelityMode;
  targetSizeBytes: number | null;
  sizeUnit: SizeUnit;
  quality: ImageQuality;
  format: ImageFormat;
  maxDimension: MaxDimension;
  advancedEnabled: boolean;
  advanced: ImageAdvancedSettings;
}

export interface ImageMeta {
  fileName: string;
  sizeBytes: number;
  width: number;
  height: number;
  /** Source container: jpeg, png, webp, avif, gif… */
  format: string;
  orientation: number;
  hasIccProfile: boolean;
  hasExif: boolean;
  hasTransparency: boolean;
  content: "photo" | "graphic";
  uniqueColours: number;
  recommendedFormat: Exclude<ImageFormat, "keep">;
  recommendationReason: string;
  /** Animated sources are passed through rather than flattened to one frame. */
  isAnimated: boolean;
}

export interface ImageResult {
  blob: Blob;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  width: number;
  height: number;
  format: string;
  /** True when compressing made it bigger, so the original came back instead. */
  keptOriginal: boolean;
  /** True when the colour profile could not be carried into this format. */
  iccDropped: boolean;
  attempts: number;
  encodeMs: number;
}
