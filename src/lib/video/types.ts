export type ResolutionOption = "auto" | "original" | "1080p" | "720p" | "480p";
export type FpsOption = "original" | 30 | 24;
export type AudioMode = "keep" | "reduce" | "remove";
export type QualityLevel = "light" | "balanced" | "maximum";
export type CompressionMode = "targetSize" | "quality";
export type SizeUnit = "KB" | "MB";
export type VideoCodec = "h264" | "h265" | "vp9";

export interface AudioStreamInfo {
  index: number;
  codecName: string;
  channels?: number;
  sampleRateHz?: number;
  bitRateKbps?: number;
  language?: string;
}

export interface VideoMeta {
  fileName: string;
  container: string;
  sizeBytes: number;
  durationSec: number;
  width: number;
  height: number;
  rFrameRate: string;
  avgFrameRate: string;
  fps: number;
  isVFR: boolean;
  /** False when the container carried no duration and we had to measure it by
   * decoding — true of streamed WebM and some interrupted recordings. */
  durationIsReliable: boolean;
  videoCodec: string;
  audioStreams: AudioStreamInfo[];
  hasAudio: boolean;
  hasMultipleAudioTracks: boolean;
}

export interface TrimRange {
  startSec: number;
  endSec: number;
}

export interface AdvancedSettings {
  crf: number;
  codec: VideoCodec;
  presetSpeed: string;
}

export type SpeedPreference = "fast" | "quality";

export interface CompressionSettings {
  mode: CompressionMode;
  /** How much encoder time to spend. "fast" is the default; see plan.ts. */
  speed: SpeedPreference;
  /** The size the user is aiming for, in bytes. Stored in bytes rather than in
   * whichever unit is on screen so the two can't drift apart. */
  targetSizeBytes: number | null;
  /** Which unit the size field is showing — presentation only. */
  sizeUnit: SizeUnit;
  quality: QualityLevel;
  resolution: ResolutionOption;
  fps: FpsOption;
  audioMode: AudioMode;
  trim: TrimRange | null;
  advancedEnabled: boolean;
  advanced: AdvancedSettings;
}

export type EncodePhase =
  | "idle"
  | "loading-core"
  | "probing"
  | "pass1"
  | "pass2"
  | "encoding"
  | "verifying"
  | "retrying"
  | "done"
  | "error"
  | "cancelled";

export interface EncodeProgress {
  phase: EncodePhase;
  fraction: number;
  etaSec: number | null;
  message?: string;
}

export interface EncodeResult {
  blob: Blob;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  inDurationSec: number;
  outDurationSec: number;
  driftMs: number;
  retried: boolean;
  /** True when compressing made the file bigger, so the original was returned
   * untouched instead. */
  keptOriginal: boolean;
  /** Audio and video still differ by more than the tolerance after a retry. */
  driftUnresolved: boolean;
}
