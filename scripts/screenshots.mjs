/**
 * Captures the main screens at phone and desktop widths, so the layout can be
 * eyeballed without a device to hand. Writes into ./screenshots.
 */
import { chromium, devices } from "@playwright/test";
import { build } from "esbuild";
import { mkdir } from "node:fs/promises";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:4321";
const outDir = new URL("../screenshots/", import.meta.url).pathname;
await mkdir(outDir, { recursive: true });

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

const viewports = [
  { name: "phone", options: devices["Pixel 7"] },
  { name: "desktop", options: { viewport: { width: 1200, height: 900 } } },
];

for (const { name, options } of viewports) {
  const context = await browser.newContext(options);
  const page = await context.newPage();
  page.on("pageerror", (error) => console.log(`[${name}] pageerror`, error.message));

  await page.goto(BASE_URL);
  await page.screenshot({ path: `${outDir}${name}-1-empty.png`, fullPage: true });

  await page.addScriptTag({ content: bundled.outputFiles[0].text });
  const bytes = await page.evaluate(() =>
    window.__fixture.makeVideoInPage({
      durationSec: 6,
      width: 640,
      height: 360,
      withAudio: true,
      jitter: true,
    }),
  );
  await page.setInputFiles('input[type="file"]', {
    name: "holiday-clip.webm",
    mimeType: "video/webm",
    buffer: Buffer.from(bytes),
  });

  await page.getByText("Length").waitFor({ timeout: 120_000 });
  await page.screenshot({ path: `${outDir}${name}-2-settings.png`, fullPage: true });

  // A target the fixture can actually beat, so the flow reaches a result.
  await page.getByRole("button", { name: "KB", exact: true }).click();
  await page.getByRole("spinbutton", { name: /Size you need/ }).fill("300");
  await page.screenshot({ path: `${outDir}${name}-2b-action.png` });
  await page.getByRole("button", { name: /^Compress$/ }).click();
  await page.waitForTimeout(2500);
  await page.screenshot({ path: `${outDir}${name}-3-progress.png`, fullPage: true });

  await page.getByTestId("result-summary").waitFor({ timeout: 240_000 });
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${outDir}${name}-4-result.png`, fullPage: true });

  console.log(`[${name}] done`);
  await context.close();
}

await browser.close();
