/**
 * Manual debugging harness: loads the app in Chromium, generates a VFR clip in
 * the page, drops it in, and prints every console line and network failure.
 * Not part of the test suite — this is for watching what the worker does.
 */
import { chromium } from "@playwright/test";
import { build } from "esbuild";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:4321";

// Compile the shared fixture generator to plain JS and expose it as a global,
// so the page and the test suite run the exact same generator code.
const bundled = await build({
  entryPoints: [new URL("../e2e/fixtures/make-video.ts", import.meta.url).pathname],
  bundle: true,
  write: false,
  format: "iife",
  globalName: "__fixture",
  target: "es2020",
});
const makeVideoBundle = bundled.outputFiles[0].text;

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH ?? "/opt/pw-browsers/chromium",
  args: ["--use-fake-ui-for-media-stream", "--autoplay-policy=no-user-gesture-required"],
});
const page = await browser.newPage();

page.on("console", (message) => console.log(`[${message.type()}]`, message.text()));
page.on("pageerror", (error) => console.log("[pageerror]", error.message));
page.on("requestfailed", (request) =>
  console.log("[requestfailed]", request.url(), request.failure()?.errorText),
);
page.on("response", (response) => {
  if (response.status() >= 400) console.log("[http]", response.status(), response.url());
});

await page.addInitScript(() => window.localStorage.setItem("debug", "ffmpeg"));
await page.goto(BASE_URL);
console.log(
  "isolated:",
  await page.evaluate(() => ({
    crossOriginIsolated: globalThis.crossOriginIsolated,
    sab: typeof SharedArrayBuffer !== "undefined",
  })),
);

await page.addScriptTag({ content: makeVideoBundle });
const bytes = await page.evaluate(() =>
  window.__fixture.makeVideoInPage({
    durationSec: 8,
    width: 640,
    height: 360,
    withAudio: true,
    jitter: true,
  }),
);
console.log("fixture bytes:", bytes.length);

await page.setInputFiles('input[type="file"]', {
  name: "screen-capture-vfr.webm",
  mimeType: "video/webm",
  buffer: Buffer.from(bytes),
});

if (process.env.COMPRESS === "1") {
  try {
    await page.getByRole("button", { name: /^Balanced/ }).click({ timeout: 60_000 });
    await page.getByRole("button", { name: /^Compress$/ }).click({ timeout: 60_000 });
  } catch (error) {
    console.log("[debug] could not start compression:", String(error).split("\n")[0]);
  }
}

await page.waitForTimeout(Number(process.env.WAIT_MS ?? 90_000));
console.log("--- final page text ---");
console.log((await page.locator("main").innerText()).slice(0, 2000));

await browser.close();
