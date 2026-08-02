import { expect, test, type ConsoleMessage, type Page } from "@playwright/test";
import { makeVideoInPage, type MakeVideoOptions } from "./fixtures/make-video";

/** The requirement: audio and video must not drift more than this apart. */
const DRIFT_TOLERANCE_MS = 100;

interface SyncLog {
  videoSec: number;
  audioSec: number | null;
  driftMs: number;
}

function collectLogs(page: Page) {
  const lines: string[] = [];
  page.on("console", (message: ConsoleMessage) => lines.push(message.text()));
  page.on("pageerror", (error) => lines.push(`PAGEERROR: ${error.message}`));
  return lines;
}

function parseSyncLogs(lines: string[]): SyncLog[] {
  const re = /\[sync\].*video=([\d.]+)s audio=(none|[\d.]+)s drift=(\d+)ms/;
  return lines.flatMap((line) => {
    const match = re.exec(line);
    if (!match) return [];
    return [
      {
        videoSec: Number(match[1]),
        audioSec: match[2] === "none" ? null : Number(match[2]),
        driftMs: Number(match[3]),
      },
    ];
  });
}

async function generateAndDrop(page: Page, name: string, options: MakeVideoOptions) {
  const bytes = await page.evaluate(makeVideoInPage, options);
  expect(bytes.length, "fixture generator produced no data").toBeGreaterThan(1000);

  await page.setInputFiles('input[type="file"]', {
    name,
    mimeType: "video/webm",
    buffer: Buffer.from(bytes),
  });
  return bytes.length;
}

test.describe("browser video compressor", () => {
  test("the page is cross-origin isolated and has SharedArrayBuffer", async ({ page }) => {
    await page.goto("/");

    const capabilities = await page.evaluate(() => ({
      crossOriginIsolated: globalThis.crossOriginIsolated,
      hasSharedArrayBuffer: typeof SharedArrayBuffer !== "undefined",
    }));

    expect(capabilities.hasSharedArrayBuffer).toBe(true);
    expect(capabilities.crossOriginIsolated).toBe(true);
    await expect(page.getByRole("heading", { level: 1 })).toContainText("small enough to send");
  });

  test("the workers are served as real JavaScript, not raw source", async ({ page }) => {
    for (const path of ["/ffmpeg/compressor.worker.js", "/ffmpeg/ffmpeg-class-worker.js"]) {
      const response = await page.request.get(path);
      expect(response.status(), `${path} should exist`).toBe(200);
      expect(response.headers()["content-type"]).toContain("javascript");
      const body = await response.text();
      // Bare specifiers surviving into the served file means it was never bundled.
      expect(body, `${path} still has unbundled imports`).not.toMatch(/from\s*["']@\//);
      expect(body).not.toMatch(/from\s*["']@ffmpeg\//);
    }
  });

  test("VFR footage with audio compresses and stays in sync", async ({ page }) => {
    const lines = collectLogs(page);
    await page.goto("/");

    await generateAndDrop(page, "screen-capture-vfr.webm", {
      durationSec: 12,
      width: 640,
      height: 360,
      withAudio: true,
      jitter: true,
    });

    // Probing must finish and surface real metadata.
    await expect(page.getByText("Length")).toBeVisible({ timeout: 120_000 });

    const probeLine = lines.find((line) => line.includes("[probe]"));
    expect(probeLine, "worker never reported probe results").toBeTruthy();
    console.log("PROBE:", probeLine);

    // Quality mode is single-pass, so this exercises the sync path fastest.
    await page.getByRole("button", { name: /^Balanced/ }).click();
    await page.getByRole("button", { name: /^Compress$/ }).click();

    await expect(page.getByText(/smaller\)/)).toBeVisible({ timeout: 240_000 });

    const syncLogs = parseSyncLogs(lines);
    console.log("SYNC LOGS:", JSON.stringify(syncLogs));
    expect(syncLogs.length, "no sync verification ran").toBeGreaterThan(0);

    // The last entry is the state of the file the user actually receives.
    const final = syncLogs[syncLogs.length - 1];
    expect(final.audioSec, "audio track was lost").not.toBeNull();
    expect(final.driftMs).toBeLessThanOrEqual(DRIFT_TOLERANCE_MS);

    // And the preview must offer the end-of-video check.
    await expect(page.getByRole("button", { name: "Jump to the end" })).toBeVisible();
  });

  test("a video with no audio track compresses without error", async ({ page }) => {
    const lines = collectLogs(page);
    await page.goto("/");

    await generateAndDrop(page, "silent.webm", {
      durationSec: 6,
      width: 480,
      height: 270,
      withAudio: false,
      jitter: false,
    });

    await expect(page.getByText("No sound in this video")).toBeVisible({ timeout: 120_000 });

    await page.getByRole("button", { name: /^Balanced/ }).click();
    await page.getByRole("button", { name: /^Compress$/ }).click();

    await expect(page.getByText(/smaller\)/)).toBeVisible({ timeout: 240_000 });

    const syncLogs = parseSyncLogs(lines);
    expect(syncLogs.length).toBeGreaterThan(0);
    expect(syncLogs[syncLogs.length - 1].audioSec).toBeNull();
  });

  test("an impossible target size is refused before encoding starts", async ({ page }) => {
    await page.goto("/");

    await generateAndDrop(page, "long-enough.webm", {
      durationSec: 8,
      width: 640,
      height: 360,
      withAudio: true,
      jitter: false,
    });

    await expect(page.getByText("Length")).toBeVisible({ timeout: 120_000 });

    // 0.05 MB over 8 seconds is far below any watchable bitrate.
    await page.getByLabel("Target size in megabytes").fill("0.05");

    await expect(page.getByText(/too small for this video's length/)).toBeVisible();
    await expect(page.getByRole("button", { name: /^Compress$/ })).toHaveCount(0);
  });
});
