/**
 * Times the encode under different plans against one generated fixture, so
 * speed claims are measured rather than assumed. Run against a served build:
 *   node scripts/serve-out.mjs & node scripts/benchmark.mjs
 */
import { chromium } from "@playwright/test";
import { build } from "esbuild";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:4321";

const bundled = await build({
  entryPoints: [new URL("../e2e/fixtures/make-video.ts", import.meta.url).pathname],
  bundle: true,
  write: false,
  format: "iife",
  globalName: "__fixture",
  target: "es2020",
});

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH ?? "/opt/pw-browsers/chromium",
  args: ["--use-fake-ui-for-media-stream", "--autoplay-policy=no-user-gesture-required"],
});
const page = await browser.newPage();
page.on("pageerror", (error) => console.log("[pageerror]", error.message));
await page.goto(BASE_URL);
await page.addScriptTag({ content: bundled.outputFiles[0].text });

const results = await page.evaluate(async () => {
  const { FFmpeg } = await import("/ffmpeg/ffmpeg-esm.js");

  // 720p so there is room for the automatic downscale to show its effect.
  const bytes = new Uint8Array(
    await window.__fixture.makeVideoInPage({
      durationSec: 10,
      width: 1280,
      height: 720,
      withAudio: true,
      jitter: true,
    }),
  );

  const threads = String(Math.min(navigator.hardwareConcurrency || 2, 8));
  const shared = (extra) => [
    "-v", "info", "-stats", "-fflags", "+genpts", "-i", "in.webm",
    "-map", "0:v:0", "-map", "0:a:0",
    "-fps_mode", "cfr", "-r", "30",
    ...extra,
    "-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p", "-threads", threads,
  ];
  const audio = ["-async", "1", "-shortest", "-c:a", "aac", "-b:a", "128k", "-ar", "48000"];
  const kbps = "900";

  const cases = [
    {
      name: "before: two-pass, source resolution",
      runs: [
        [...shared([]), "-b:v", `${kbps}k`, "-pass", "1", "-an", "-f", "null", "/dev/null"],
        [...shared([]), "-b:v", `${kbps}k`, "-pass", "2", ...audio, "-movflags", "+faststart", "o.mp4"],
      ],
    },
    {
      name: "after: one pass, auto downscale to 480p",
      runs: [
        [...shared(["-vf", "scale=-2:480"]), "-b:v", `${kbps}k`, "-maxrate", "1350k",
         "-bufsize", "1800k", ...audio, "-movflags", "+faststart", "o.mp4"],
      ],
    },
    {
      name: "one pass, source resolution",
      runs: [
        [...shared([]), "-b:v", `${kbps}k`, "-maxrate", "1350k", "-bufsize", "1800k",
         ...audio, "-movflags", "+faststart", "o.mp4"],
      ],
    },
  ];

  const out = [];
  for (const testCase of cases) {
    const ffmpeg = new FFmpeg();
    await ffmpeg.load({
      coreURL: "/ffmpeg/ffmpeg-core.js",
      wasmURL: "/ffmpeg/ffmpeg-core.wasm",
      workerURL: "/ffmpeg/ffmpeg-core.worker.js",
      classWorkerURL: "/ffmpeg/ffmpeg-class-worker.js",
    });
    await ffmpeg.writeFile("in.webm", bytes.slice());

    const started = performance.now();
    for (const args of testCase.runs) await ffmpeg.exec(args);
    const elapsedMs = performance.now() - started;

    let size = null;
    try { size = (await ffmpeg.readFile("o.mp4")).length; } catch {}
    out.push({ name: testCase.name, seconds: +(elapsedMs / 1000).toFixed(1), sizeKb: size ? Math.round(size / 1024) : null });
    ffmpeg.terminate();
  }
  return out;
});

console.log(JSON.stringify(results, null, 2));
await browser.close();
