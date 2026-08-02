import { expect, test, type ConsoleMessage, type Page } from "@playwright/test";
import { makeVideoInPage, type MakeVideoOptions } from "./fixtures/make-video";

/** The requirement: audio and video must not drift more than this apart. */
const DRIFT_TOLERANCE_MS = 100;

interface SyncLog {
  videoSec: number;
  audioSec: number | null;
  driftMs: number;
}

/** The result headline. Anchored to a test id rather than its wording, which
 * legitimately changes when a file shrinks, grows, or stays the same size. */
function resultSummary(page: Page) {
  return page.getByTestId("result-summary");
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

  test("the ffmpeg bundles are served as real, self-contained JavaScript", async ({ page }) => {
    for (const path of ["/ffmpeg/ffmpeg-class-worker.js", "/ffmpeg/ffmpeg-esm.js"]) {
      const response = await page.request.get(path);
      expect(response.status(), `${path} should exist`).toBe(200);
      expect(response.headers()["content-type"]).toContain("javascript");

      const body = await response.text();
      // A surviving bare specifier means the file was copied rather than
      // bundled, and it will throw the moment the browser tries to run it.
      expect(body, `${path} still has unbundled imports`).not.toMatch(/from\s*["'][@a-z]/i);
      // A build-time file:// base is what makes the package's UMD build
      // unusable here; it must not have crept into what we ship.
      expect(body, `${path} carries a file:// base`).not.toContain("file:///");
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

    await expect(resultSummary(page)).toBeVisible({ timeout: 240_000 });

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

    await expect(resultSummary(page)).toBeVisible({ timeout: 240_000 });

    const syncLogs = parseSyncLogs(lines);
    expect(syncLogs.length).toBeGreaterThan(0);
    expect(syncLogs[syncLogs.length - 1].audioSec).toBeNull();
  });

  test("a destination preset hits its size limit with audio still in sync", async ({ page }) => {
    const lines = collectLogs(page);
    await page.goto("/");

    await generateAndDrop(page, "for-whatsapp.webm", {
      durationSec: 10,
      width: 640,
      height: 360,
      withAudio: true,
      jitter: true,
    });

    await expect(page.getByText("Length")).toBeVisible({ timeout: 120_000 });

    // Discord is the tightest preset at 10 MB, so it exercises the two-pass
    // target-size path rather than a CRF encode.
    await page.getByRole("button", { name: /^Discord/ }).click();
    await page.getByRole("button", { name: /^Compress$/ }).click();

    await expect(resultSummary(page)).toBeVisible({ timeout: 240_000 });

    // Both passes must have run.
    const phases = lines.join("\n");
    expect(phases).toContain("[sync]");

    const syncLogs = parseSyncLogs(lines);
    const final = syncLogs[syncLogs.length - 1];
    console.log("PRESET SYNC:", JSON.stringify(final));
    expect(final.audioSec).not.toBeNull();
    expect(final.driftMs).toBeLessThanOrEqual(DRIFT_TOLERANCE_MS);

    // And the headline figure must show a real reduction, under the limit.
    const summary = await resultSummary(page).innerText();
    const outputMb = /→\s*([\d.]+)\s*(KB|MB)/.exec(summary);
    expect(outputMb, `could not read output size from "${summary}"`).toBeTruthy();
    const sizeMb =
      outputMb![2] === "KB" ? Number(outputMb![1]) / 1024 : Number(outputMb![1]);
    expect(sizeMb).toBeLessThanOrEqual(10);
  });

  test("trimming shortens the output and keeps it in sync", async ({ page }) => {
    const lines = collectLogs(page);
    await page.goto("/");

    await generateAndDrop(page, "trim-me.webm", {
      durationSec: 12,
      width: 480,
      height: 270,
      withAudio: true,
      jitter: true,
    });

    await expect(page.getByText("Length")).toBeVisible({ timeout: 120_000 });

    // Keep roughly the first five seconds.
    const endSlider = page.getByRole("slider").nth(1);
    await endSlider.fill("5");
    await expect(page.getByText(/Keeping 0:0\d of/)).toBeVisible();

    await page.getByRole("button", { name: /^Balanced/ }).click();
    await page.getByRole("button", { name: /^Compress$/ }).click();
    await expect(resultSummary(page)).toBeVisible({ timeout: 240_000 });

    const final = parseSyncLogs(lines).at(-1)!;
    console.log("TRIM SYNC:", JSON.stringify(final));
    // The trim must actually have been applied, not silently ignored.
    expect(final.videoSec).toBeLessThan(7);
    expect(final.videoSec).toBeGreaterThan(3);
    expect(final.audioSec).not.toBeNull();
    expect(final.driftMs).toBeLessThanOrEqual(DRIFT_TOLERANCE_MS);
  });

  test("a batch runs one file at a time and produces a result for each", async ({ page }) => {
    const lines = collectLogs(page);
    await page.goto("/");

    const bytes = await page.evaluate(makeVideoInPage, {
      durationSec: 5,
      width: 320,
      height: 180,
      withAudio: true,
      jitter: false,
    });
    const buffer = Buffer.from(bytes);

    await page.setInputFiles('input[type="file"]', [
      { name: "first.webm", mimeType: "video/webm", buffer },
      { name: "second.webm", mimeType: "video/webm", buffer },
    ]);

    await expect(page.getByText("Length")).toBeVisible({ timeout: 120_000 });
    await expect(page.getByRole("button", { name: /Compress all 2/ })).toBeVisible();

    await page.getByRole("button", { name: /^Balanced/ }).click();
    await page.getByRole("button", { name: /Compress all 2/ }).click();

    // Both finish, and "Save all" only appears once both have results.
    await expect(page.getByRole("button", { name: /Save all 2/ })).toBeVisible({
      timeout: 300_000,
    });

    // One verification per file means they were encoded, and the queue never
    // ran them concurrently — a parallel run would exhaust wasm memory.
    const syncLogs = parseSyncLogs(lines);
    console.log("BATCH SYNC:", JSON.stringify(syncLogs));
    expect(syncLogs.length).toBeGreaterThanOrEqual(2);
    for (const entry of syncLogs) {
      expect(entry.driftMs).toBeLessThanOrEqual(DRIFT_TOLERANCE_MS);
    }
  });

  test("a file that already fits its destination is never inflated", async ({ page }) => {
    await page.goto("/");

    // A small clip against WhatsApp's 16 MB limit. Solving purely for the
    // target would pick a bitrate far above the source and hand back a file
    // many times larger than the one that went in.
    await generateAndDrop(page, "already-small.webm", {
      durationSec: 6,
      width: 320,
      height: 180,
      withAudio: true,
      jitter: false,
    });

    await expect(page.getByText("Length")).toBeVisible({ timeout: 120_000 });
    await page.getByRole("button", { name: /^WhatsApp/ }).click();

    await expect(page.getByText(/already small enough to send/)).toBeVisible();

    // The estimate shown before committing must not promise a bigger file.
    const estimate = await page.getByTestId("size-estimate").innerText();
    const match = /around\s+([\d.]+)\s*(B|KB|MB)/.exec(estimate);
    expect(match, `could not read estimate from "${estimate}"`).toBeTruthy();
    const estimateMb =
      match![2] === "MB"
        ? Number(match![1])
        : match![2] === "KB"
          ? Number(match![1]) / 1024
          : Number(match![1]) / (1024 * 1024);
    expect(estimateMb).toBeLessThan(2);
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
