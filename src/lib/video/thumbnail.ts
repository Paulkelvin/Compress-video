/**
 * Grabs a frame to use as a poster image.
 *
 * Without one, a <video> that hasn't been played renders as a black rectangle,
 * which reads as "broken" rather than "not started" — especially in a
 * before/after pair where both panels are black.
 */

const THUMBNAIL_MAX_WIDTH = 480;
const THUMBNAIL_TIMEOUT_MS = 10_000;
/** Not the very first frame: recordings often open on black or a fade-in. */
const PREFERRED_SEEK_SEC = 0.5;

export function capturePosterFromUrl(url: string): Promise<string | null> {
  return new Promise((resolve) => {
    const video = document.createElement("video");
    video.preload = "metadata";
    video.muted = true;
    video.playsInline = true;
    // Object URLs are same-origin, so the canvas stays untainted.
    video.crossOrigin = "anonymous";

    let settled = false;
    const finish = (value: string | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      video.removeAttribute("src");
      video.load();
      resolve(value);
    };

    const timer = window.setTimeout(() => finish(null), THUMBNAIL_TIMEOUT_MS);

    const draw = () => {
      try {
        const width = video.videoWidth;
        const height = video.videoHeight;
        if (!width || !height) return finish(null);

        const scale = Math.min(1, THUMBNAIL_MAX_WIDTH / width);
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(width * scale));
        canvas.height = Math.max(1, Math.round(height * scale));

        const context = canvas.getContext("2d");
        if (!context) return finish(null);
        context.drawImage(video, 0, 0, canvas.width, canvas.height);
        finish(canvas.toDataURL("image/jpeg", 0.7));
      } catch {
        // A tainted canvas or an unsupported codec — a missing poster is not
        // worth failing the whole file over.
        finish(null);
      }
    };

    video.onseeked = draw;
    video.onloadeddata = () => {
      if (video.currentTime > 0) {
        draw();
        return;
      }
      const target = Number.isFinite(video.duration)
        ? Math.min(PREFERRED_SEEK_SEC, Math.max(video.duration - 0.05, 0))
        : PREFERRED_SEEK_SEC;
      if (target > 0) video.currentTime = target;
      else draw();
    };
    video.onerror = () => finish(null);

    video.src = url;
  });
}
