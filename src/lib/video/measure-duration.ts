/**
 * Measures the duration of a file whose container doesn't carry one.
 *
 * Streamed WebM — anything from MediaRecorder, and many screen-capture tools —
 * has no duration in its header, so ffprobe reports 0. Every target-size
 * calculation divides by duration, so we have to establish it some other way.
 *
 * The browser's own demuxer can work it out by seeking past the end, which is
 * effectively instant. The alternative, decoding the whole file with ffmpeg to
 * read the final timestamp, would take minutes on a large video.
 */

/** Far beyond any real video; the browser clamps the seek to the true end. */
const SEEK_BEYOND_END_SEC = 1e101;
const MEASURE_TIMEOUT_MS = 15_000;

export function measureDurationFromUrl(url: string): Promise<number> {
  return new Promise((resolve) => {
    const video = document.createElement("video");
    video.preload = "metadata";
    video.muted = true;

    let settled = false;
    const finish = (value: number) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      video.removeAttribute("src");
      video.load();
      resolve(Number.isFinite(value) && value > 0 ? value : 0);
    };

    const timer = window.setTimeout(() => finish(0), MEASURE_TIMEOUT_MS);

    video.onloadedmetadata = () => {
      if (Number.isFinite(video.duration) && video.duration > 0) {
        finish(video.duration);
        return;
      }
      // Duration is Infinity: nudge the browser into scanning to the real end.
      video.onseeked = () => finish(video.duration);
      video.ontimeupdate = () => {
        if (Number.isFinite(video.duration)) finish(video.duration);
      };
      video.currentTime = SEEK_BEYOND_END_SEC;
    };

    video.onerror = () => finish(0);
    video.src = url;
  });
}
