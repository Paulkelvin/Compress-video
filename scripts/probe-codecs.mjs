/**
 * Asks the ffmpeg.wasm core which decoders it actually has. Definitive, unlike
 * grepping the wasm binary for codec names. Run against a served build:
 *   node scripts/serve-out.mjs & node scripts/probe-codecs.mjs
 */
import { chromium } from "@playwright/test";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:4321";

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH ?? "/opt/pw-browsers/chromium",
});
const page = await browser.newPage();
page.on("pageerror", (error) => console.log("[pageerror]", error.message));
await page.goto(BASE_URL);

const result = await page.evaluate(async () => {
  const { FFmpeg } = await import("/ffmpeg/ffmpeg-esm.js");
  const ffmpeg = new FFmpeg();
  const lines = [];
  ffmpeg.on("log", ({ message }) => lines.push(message));
  await ffmpeg.load({
    coreURL: "/ffmpeg/ffmpeg-core.js",
    wasmURL: "/ffmpeg/ffmpeg-core.wasm",
    workerURL: "/ffmpeg/ffmpeg-core.worker.js",
    classWorkerURL: "/ffmpeg/ffmpeg-class-worker.js",
  });
  await ffmpeg.exec(["-hide_banner", "-decoders"]);
  const decoders = lines.slice();
  lines.length = 0;
  await ffmpeg.exec(["-hide_banner", "-encoders"]);
  const encoders = lines.slice();
  ffmpeg.terminate();
  return { decoders, encoders };
});

const interesting = /\b(hevc|h264|vp8|vp9|av1|aac|opus|mp3|vorbis|prores|mpeg4|libx264|libx265|libvpx)\b/i;

console.log("=== DECODERS ===");
for (const line of result.decoders) if (interesting.test(line)) console.log(line.trim());
console.log("\n=== ENCODERS ===");
for (const line of result.encoders) if (interesting.test(line)) console.log(line.trim());

await browser.close();
