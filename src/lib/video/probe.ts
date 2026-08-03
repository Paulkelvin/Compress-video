import type { AudioStreamInfo, VideoMeta } from "./types";

interface FFProbeStream {
  index: number;
  codec_type?: string;
  codec_name?: string;
  width?: number;
  height?: number;
  r_frame_rate?: string;
  avg_frame_rate?: string;
  duration?: string;
  channels?: number;
  sample_rate?: string;
  bit_rate?: string;
  tags?: Record<string, string>;
}

interface FFProbeFormat {
  duration?: string;
  size?: string;
  filename?: string;
  format_name?: string;
}

interface FFProbeOutput {
  streams?: FFProbeStream[];
  format?: FFProbeFormat;
}

/** Parses ffprobe fraction strings like "30000/1001" or "30/1" into a float. */
export function parseFraction(value: string | undefined): number {
  if (!value) return 0;
  const [numStr, denStr] = value.split("/");
  const num = Number(numStr);
  const den = denStr !== undefined ? Number(denStr) : 1;
  if (!Number.isFinite(num) || !Number.isFinite(den) || den === 0) return 0;
  return num / den;
}

/**
 * Treats a file as VFR when the container's nominal frame rate diverges
 * meaningfully from the actual average frame rate. A small threshold would
 * flag ordinary NTSC rounding (30000/1001 vs 30/1, ~0.1% apart) as VFR, so
 * this uses a wider band that only trips on genuine drift.
 */
const VFR_RELATIVE_THRESHOLD = 0.02;

/** Above this, a reported "frame rate" is a container timebase, not a cadence.
 * Matroska routinely reports r_frame_rate=1000/1 for its millisecond timebase. */
const IMPLAUSIBLE_FPS = 240;

export function detectVFR(rFrameRate: string, avgFrameRate: string): boolean {
  const r = parseFraction(rFrameRate);
  const avg = parseFraction(avgFrameRate);

  // A missing or nonsense average means the container has no idea what the
  // cadence is — true of WebM/Matroska screen recordings, which are the most
  // VFR files there are. Normalising is the safe call; assuming CFR is what
  // makes audio drift.
  if (avg <= 0 || r <= 0) return true;

  const relativeDiff = Math.abs(r - avg) / Math.max(r, avg);
  return relativeDiff > VFR_RELATIVE_THRESHOLD;
}

/**
 * Best honest guess at the real frame rate; 0 when the file doesn't say.
 * Without an average to corroborate it, r_frame_rate is not evidence of a
 * cadence — for Matroska it is just the timebase — so an unknown average
 * means unknown fps rather than whatever r_frame_rate claims.
 */
export function resolveFps(rFrameRate: string, avgFrameRate: string): number {
  const avg = parseFraction(avgFrameRate);
  if (avg > 0 && avg <= IMPLAUSIBLE_FPS) return avg;
  if (avg > 0) return 0;

  const r = parseFraction(rFrameRate);
  // A round, high r_frame_rate with no average is a timebase artefact.
  return r > 0 && r < 120 ? r : 0;
}

export function parseProbeJson(
  raw: string,
  fileName: string,
  sizeBytes: number,
): VideoMeta {
  const parsed: FFProbeOutput = JSON.parse(raw);
  const streams = parsed.streams ?? [];
  const videoStream = streams.find((s) => s.codec_type === "video");
  const audioStreamsRaw = streams.filter((s) => s.codec_type === "audio");

  if (!videoStream) {
    const audioOnly = audioStreamsRaw.length > 0;
    throw new Error(
      audioOnly
        ? "This file only has sound in it — there's no video to compress."
        : "We couldn't find any video in this file. It may not be a video, or it may be damaged.",
    );
  }

  const durationSec =
    Number(videoStream.duration) ||
    Number(parsed.format?.duration) ||
    0;

  const rFrameRate = videoStream.r_frame_rate ?? "0/0";
  const avgFrameRate = videoStream.avg_frame_rate ?? "0/0";
  const fps = resolveFps(rFrameRate, avgFrameRate);

  const audioStreams: AudioStreamInfo[] = audioStreamsRaw.map((s) => ({
    index: s.index,
    codecName: s.codec_name ?? "unknown",
    channels: s.channels,
    sampleRateHz: s.sample_rate ? Number(s.sample_rate) : undefined,
    bitRateKbps: s.bit_rate ? Math.round(Number(s.bit_rate) / 1000) : undefined,
    language: s.tags?.language,
  }));

  const container = (parsed.format?.format_name ?? "").split(",")[0] || "";

  return {
    fileName,
    container,
    sizeBytes,
    durationSec,
    width: videoStream.width ?? 0,
    height: videoStream.height ?? 0,
    rFrameRate,
    avgFrameRate,
    fps,
    isVFR: detectVFR(rFrameRate, avgFrameRate),
    durationIsReliable: durationSec > 0,
    videoCodec: videoStream.codec_name ?? "unknown",
    audioStreams,
    hasAudio: audioStreams.length > 0,
    hasMultipleAudioTracks: audioStreams.length > 1,
  };
}

/**
 * Video codecs this ffmpeg.wasm core can decode, confirmed by running
 * `ffmpeg -decoders` against the shipped build (scripts/probe-codecs.mjs).
 * HEVC is on the list, so iPhone footage decodes natively — as do ProRes and
 * AV1. Anything absent should be named in the error rather than surfacing as
 * an encode failure with no explanation.
 */
const DECODABLE_VIDEO_CODECS = new Set([
  "h264",
  "hevc",
  "vp8",
  "vp9",
  "av1",
  "mpeg4",
  "prores",
  "mpeg2video",
  "mjpeg",
  "theora",
  "wmv3",
  "vc1",
]);

/** Human-facing names for the formats people actually meet. */
const CODEC_LABELS: Record<string, string> = {
  hevc: "HEVC (H.265)",
  h264: "H.264",
  av1: "AV1",
  prores: "Apple ProRes",
  vp9: "VP9",
  vp8: "VP8",
};

export function describeCodec(codecName: string): string {
  return CODEC_LABELS[codecName] ?? codecName.toUpperCase();
}

export function isDecodableVideoCodec(codecName: string): boolean {
  return DECODABLE_VIDEO_CODECS.has(codecName);
}

/** MP4/MOV-compatible audio codecs that are safe to stream-copy. */
const MP4_SAFE_AUDIO_CODECS = new Set(["aac", "mp3", "ac3", "eac3", "alac"]);

export function isAudioCopyCompatible(meta: VideoMeta, outputContainer: "mp4" | "webm"): boolean {
  if (!meta.hasAudio) return true;
  const primary = meta.audioStreams[0];
  if (outputContainer === "webm") {
    return primary.codecName === "opus" || primary.codecName === "vorbis";
  }
  return MP4_SAFE_AUDIO_CODECS.has(primary.codecName);
}
