/**
 * Builds test videos inside the browser with canvas.captureStream() +
 * MediaRecorder. Canvas capture is genuinely variable frame rate — frames are
 * emitted when the canvas changes, not on a fixed clock — which is the same
 * shape as a screen recording or a phone capture, and exactly the input that
 * makes naive re-encoding drift.
 *
 * This runs via page.evaluate, so it must be a self-contained string of code
 * with no imports.
 */
export interface MakeVideoOptions {
  durationSec: number;
  width: number;
  height: number;
  withAudio: boolean;
  /** Stalls rendering periodically so the frame rate genuinely varies. */
  jitter: boolean;
}

export const makeVideoInPage = async (options: MakeVideoOptions): Promise<number[]> => {
  const { durationSec, width, height, withAudio, jitter } = options;

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d")!;

  const stream = canvas.captureStream();

  let audioContext: AudioContext | null = null;
  if (withAudio) {
    audioContext = new AudioContext();
    const oscillator = audioContext.createOscillator();
    const destination = audioContext.createMediaStreamDestination();
    const gain = audioContext.createGain();
    gain.gain.value = 0.1;
    oscillator.frequency.value = 440;
    oscillator.connect(gain);
    gain.connect(destination);
    oscillator.start();
    destination.stream.getAudioTracks().forEach((track) => stream.addTrack(track));
  }

  const chunks: BlobPart[] = [];
  const recorder = new MediaRecorder(stream, { mimeType: "video/webm" });
  recorder.ondataavailable = (event) => {
    if (event.data.size > 0) chunks.push(event.data);
  };

  const finished = new Promise<void>((resolve) => {
    recorder.onstop = () => resolve();
  });

  recorder.start(200);
  const startMs = performance.now();

  // Draw a moving marker plus a frame counter so drift is visually checkable.
  let frame = 0;
  await new Promise<void>((resolve) => {
    const draw = () => {
      const elapsedMs = performance.now() - startMs;
      if (elapsedMs >= durationSec * 1000) {
        resolve();
        return;
      }
      frame++;
      const t = elapsedMs / 1000;
      context.fillStyle = `hsl(${(t * 40) % 360} 70% 45%)`;
      context.fillRect(0, 0, width, height);
      context.fillStyle = "#fff";
      context.font = `${Math.round(height / 8)}px monospace`;
      context.fillText(`${t.toFixed(2)}s`, 20, height / 2);
      context.fillText(`f${frame}`, 20, height / 2 + height / 6);
      context.fillRect(((t * 120) % width) - 15, height - 40, 30, 30);

      if (jitter && frame % 7 === 0) {
        // Burn time on the main thread so frames are unevenly spaced.
        const busyUntil = performance.now() + 45;
        while (performance.now() < busyUntil) {
          /* deliberate stall */
        }
      }
      requestAnimationFrame(draw);
    };
    requestAnimationFrame(draw);
  });

  recorder.stop();
  await finished;
  stream.getTracks().forEach((track) => track.stop());
  await audioContext?.close();

  const blob = new Blob(chunks, { type: "video/webm" });
  const bytes = new Uint8Array(await blob.arrayBuffer());
  // Playwright serialises the return value as JSON, so hand back a plain array.
  return Array.from(bytes);
};
