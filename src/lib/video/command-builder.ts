import type { VideoCodec } from "./types";
import type { ResolvedPlan } from "./plan";

/** Pass 1 discards its output. Must not be "-": that means stdout, which
 * ffmpeg.wasm cannot write to and aborts on. */
const NULL_OUTPUT_NAME = "/dev/null";

function codecToFfmpegArgs(codec: VideoCodec): { encoder: string; extra: string[] } {
  switch (codec) {
    case "h264":
      return { encoder: "libx264", extra: [] };
    case "h265":
      return { encoder: "libx265", extra: ["-tag:v", "hvc1"] };
    case "vp9":
      return { encoder: "libvpx-vp9", extra: ["-row-mt", "1"] };
  }
}

/**
 * ffprobe and ffmpeg share one wasm module, and `ffprobe -v error` leaves the
 * global log level at ERROR. The `frame=... time=...` stats line is logged at
 * INFO, so without resetting the level here every later encode runs silently
 * and the progress bar never moves. `-stats` then guarantees the line is
 * emitted even though stderr isn't a terminal.
 */
export const LOG_LEVEL_ARGS = ["-v", "info", "-stats"];

function buildInputAndMapArgs(inputName: string, plan: ResolvedPlan): string[] {
  const args: string[] = [...LOG_LEVEL_ARGS, "-fflags", "+genpts"];

  // `-ss` before `-i` seeks rather than decoding and discarding everything up
  // to the start point, which is the difference between instant and minutes on
  // a long video. Since the video is re-encoded (never stream-copied), the seek
  // is frame-accurate rather than snapping to the previous keyframe. `-t` takes
  // a duration, avoiding the ambiguity of whether `-to` counts from the file
  // start or the seek point.
  if (plan.trim) {
    args.push("-ss", plan.trim.startSec.toFixed(3));
  }

  args.push("-i", inputName);

  if (plan.trim) {
    args.push("-t", (plan.trim.endSec - plan.trim.startSec).toFixed(3));
  }

  args.push("-map", "0:v:0");
  if (plan.audioAction !== "remove") {
    args.push("-map", "0:a:0");
  }

  const vf: string[] = [];
  if (plan.height > 0) vf.push(`scale=-2:${plan.height}`);
  if (vf.length > 0) args.push("-vf", vf.join(","));

  if (plan.forceCfr) args.push("-fps_mode", "cfr");
  if (plan.targetFps) args.push("-r", String(plan.targetFps));

  return args;
}

function buildAudioArgs(plan: ResolvedPlan): string[] {
  if (plan.audioAction === "remove") return ["-an"];

  // `-shortest` ends both streams together. Converting variable timestamps to
  // a fixed rate rounds the video to whole frames while the audio keeps its
  // own length, so the two tails can finish up to a couple of hundred
  // milliseconds apart — enough to trip the drift check even though the file
  // plays in sync throughout. Losing a fraction of a second from the end of
  // one stream is a far better trade than shipping a mismatch.
  const args = ["-async", "1", "-shortest"];

  if (plan.audioAction === "copy") {
    return [...args, "-c:a", "copy"];
  }
  const audioEncoder = plan.container === "webm" ? "libopus" : "aac";
  return [...args, "-c:a", audioEncoder, "-b:a", `${plan.audioKbps}k`, "-ar", "48000"];
}

function buildVideoCodecArgs(plan: ResolvedPlan): string[] {
  const { encoder, extra } = codecToFfmpegArgs(plan.codec);
  return [
    "-c:v",
    encoder,
    ...extra,
    "-preset",
    plan.presetSpeed,
    "-pix_fmt",
    "yuv420p",
    // Never leave this to the encoder's default — see threads.ts.
    "-threads",
    String(plan.threads),
  ];
}

function buildContainerArgs(plan: ResolvedPlan): string[] {
  return plan.container === "mp4" ? ["-movflags", "+faststart"] : [];
}

/** Single-pass encode: used for CRF (quality slider) mode and bitrate-cap presets. */
export function buildSinglePassArgs(
  inputName: string,
  outputName: string,
  plan: ResolvedPlan,
): string[] {
  const args = [...buildInputAndMapArgs(inputName, plan), ...buildVideoCodecArgs(plan)];

  if (plan.crf != null) {
    args.push("-crf", String(plan.crf));
  } else if (plan.videoKbps != null) {
    const maxrate = Math.round(plan.videoKbps * 1.5);
    const bufsize = Math.round(plan.videoKbps * 2);
    args.push("-b:v", `${plan.videoKbps}k`, "-maxrate", `${maxrate}k`, "-bufsize", `${bufsize}k`);
  }

  args.push(...buildAudioArgs(plan), ...buildContainerArgs(plan), outputName);
  return args;
}

/** Two-pass encode: used for target-size mode, since CRF can't hit a size accurately. */
export function buildTwoPassArgs(
  inputName: string,
  outputName: string,
  plan: ResolvedPlan,
): { pass1: string[]; pass2: string[] } {
  if (plan.videoKbps == null) {
    throw new Error("Two-pass encoding requires a resolved video bitrate.");
  }
  const shared = [...buildInputAndMapArgs(inputName, plan), ...buildVideoCodecArgs(plan)];
  const bitrateArgs = ["-b:v", `${plan.videoKbps}k`];

  const pass1 = [
    ...shared,
    ...bitrateArgs,
    "-pass",
    "1",
    "-an",
    "-f",
    "null",
    NULL_OUTPUT_NAME,
  ];

  const pass2 = [
    ...shared,
    ...bitrateArgs,
    "-pass",
    "2",
    ...buildAudioArgs(plan),
    ...buildContainerArgs(plan),
    outputName,
  ];

  return { pass1, pass2 };
}

export function buildFfprobeArgs(inputName: string, outputName: string): string[] {
  return [
    "-v",
    "error",
    "-show_format",
    "-show_streams",
    "-of",
    "json",
    inputName,
    "-o",
    outputName,
  ];
}
