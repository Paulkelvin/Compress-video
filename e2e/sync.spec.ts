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

/** The size field is the primary control now that presets are gone. */
function sizeField(page: Page) {
  return page.getByRole("spinbutton", { name: /Size you need/ });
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

/** Pulls a size in KB out of any of the "1.2 MB" / "948 KB" strings on screen. */
function readKb(text: string): number {
  const match = /([\d.]+)\s*(B|KB|MB)/.exec(text);
  if (!match) return 0;
  const value = Number(match[1]);
  if (match[2] === "MB") return value * 1024;
  if (match[2] === "B") return value / 1024;
  return value;
}

/** The quality picker now lives as a dropdown inside the action card. */
async function selectQuality(page: Page, level: "light" | "balanced" | "maximum") {
  await page.getByLabel("How to choose the size").selectOption("quality");
  await page.getByLabel("How hard to squeeze").selectOption(level);
}

/** Sets the target in MB, which the size field expects once a file is loaded. */
async function setTargetMb(page: Page, megabytes: number) {
  await page.getByRole("button", { name: "MB", exact: true }).click();
  await sizeField(page).fill(String(megabytes));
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

  test("the first screen is only the drop zone", async ({ page }) => {
    await page.goto("/");

    await expect(page.getByRole("button", { name: "Choose a file" })).toBeVisible();
    // Nothing to configure until there is something to configure.
    await expect(page.getByText("How small does it need to be?")).toHaveCount(0);
    await expect(page.getByText("Advanced")).toHaveCount(0);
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

    await expect(page.getByText("Length")).toBeVisible({ timeout: 120_000 });

    const probeLine = lines.find((line) => line.includes("[probe]"));
    expect(probeLine, "never reported probe results").toBeTruthy();
    console.log("PROBE:", probeLine);

    // Quality mode is single-pass, so this exercises the sync path fastest.
    await selectQuality(page, "balanced");
    await page.getByRole("button", { name: /^Compress$/ }).click();

    await expect(resultSummary(page)).toBeVisible({ timeout: 240_000 });

    const syncLogs = parseSyncLogs(lines);
    console.log("SYNC LOGS:", JSON.stringify(syncLogs));
    expect(syncLogs.length, "no sync verification ran").toBeGreaterThan(0);

    const final = syncLogs[syncLogs.length - 1];
    expect(final.audioSec, "audio track was lost").not.toBeNull();
    expect(final.driftMs).toBeLessThanOrEqual(DRIFT_TOLERANCE_MS);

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

    await selectQuality(page, "balanced");
    await page.getByRole("button", { name: /^Compress$/ }).click();

    await expect(resultSummary(page)).toBeVisible({ timeout: 240_000 });

    const syncLogs = parseSyncLogs(lines);
    expect(syncLogs.length).toBeGreaterThan(0);
    expect(syncLogs[syncLogs.length - 1].audioSec).toBeNull();
  });

  test("a typed target size is met, with audio still in sync", async ({ page }) => {
    const lines = collectLogs(page);
    await page.goto("/");

    await generateAndDrop(page, "needs-to-fit.webm", {
      durationSec: 10,
      width: 640,
      height: 360,
      withAudio: true,
      jitter: true,
    });

    await expect(page.getByText("Length")).toBeVisible({ timeout: 120_000 });

    // A real reduction from the ~1MB fixture, via the two-pass path.
    await page.getByRole("button", { name: "KB", exact: true }).click();
    await sizeField(page).fill("400");

    await page.getByRole("button", { name: /^Compress$/ }).click();
    await expect(resultSummary(page)).toBeVisible({ timeout: 240_000 });

    const final = parseSyncLogs(lines).at(-1)!;
    console.log("TARGET SYNC:", JSON.stringify(final));
    expect(final.audioSec).not.toBeNull();
    expect(final.driftMs).toBeLessThanOrEqual(DRIFT_TOLERANCE_MS);

    // Landing under the number that was asked for is the whole point.
    const summary = await resultSummary(page).innerText();
    const match = /→\s*([\d.]+)\s*(B|KB|MB)/.exec(summary);
    expect(match, `could not read output size from "${summary}"`).toBeTruthy();
    const kb =
      match![2] === "MB"
        ? Number(match![1]) * 1024
        : match![2] === "B"
          ? Number(match![1]) / 1024
          : Number(match![1]);
    expect(kb).toBeLessThanOrEqual(400);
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

    // One track, two handles: the end handle is the second slider.
    await page.getByRole("slider", { name: "End of the part to keep" }).fill("5");
    await expect(page.getByText(/Keeping 0:0\d/)).toBeVisible();

    await selectQuality(page, "balanced");
    await page.getByRole("button", { name: /^Compress$/ }).click();
    await expect(resultSummary(page)).toBeVisible({ timeout: 240_000 });

    const final = parseSyncLogs(lines).at(-1)!;
    console.log("TRIM SYNC:", JSON.stringify(final));
    expect(final.videoSec).toBeLessThan(7);
    expect(final.videoSec).toBeGreaterThan(3);
    expect(final.audioSec).not.toBeNull();
    expect(final.driftMs).toBeLessThanOrEqual(DRIFT_TOLERANCE_MS);
  });

  test("a batch runs one file at a time and offers a single zip", async ({ page }) => {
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
    await selectQuality(page, "balanced");
    await page.getByRole("button", { name: /Compress all 2/ }).click();

    await expect(page.getByRole("button", { name: /Save all 2 as a zip/ })).toBeVisible({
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

  test("a file already under the target is offered as-is, not compressed", async ({ page }) => {
    await page.goto("/");

    await generateAndDrop(page, "already-small.webm", {
      durationSec: 6,
      width: 320,
      height: 180,
      withAudio: true,
      jitter: false,
    });

    await expect(page.getByText("Length")).toBeVisible({ timeout: 120_000 });

    // Ask for far more room than the file needs — large enough that even
    // read as KB it would still dwarf the source, so this exercises "really
    // already fits" rather than the "did you mean KB?" unit-mistake fix.
    await setTargetMb(page, 2000);

    await expect(page.getByText(/already small enough/i)).toBeVisible();
    await expect(page.getByRole("button", { name: "Use it as it is" })).toBeVisible();
    // No invitation to do pointless work.
    await expect(page.getByRole("button", { name: /^Compress$/ })).toHaveCount(0);
  });

  test("typing a KB-sized number while the unit is still on MB offers a fix, not a dead end", async ({
    page,
  }) => {
    await page.goto("/");

    await generateAndDrop(page, "clip.webm", {
      durationSec: 6,
      width: 320,
      height: 180,
      withAudio: true,
      jitter: false,
    });
    await expect(page.getByText("Length")).toBeVisible({ timeout: 120_000 });

    // Typed as if meaning KB, but the toggle was never switched off MB. 300
    // (as KB, after the fix) comfortably clears the video's own bitrate
    // floor for this short a clip, unlike a number small enough to be
    // impossible for video regardless of units.
    await page.getByRole("button", { name: "MB", exact: true }).click();
    await sizeField(page).fill("300");

    // No dead end: a named fix appears instead of a silent "already small
    // enough" with no way to actually compress.
    await expect(page.getByRole("button", { name: /^Compress$/ })).toHaveCount(0);
    await page.getByRole("button", { name: "Use KB instead" }).click();

    await expect(page.getByRole("button", { name: "KB", exact: true })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(sizeField(page)).toHaveValue("300");
    await expect(page.getByRole("button", { name: /^Compress$/ })).toBeVisible();
  });

  test("the result is never larger than the file that went in", async ({ page }) => {
    const lines = collectLogs(page);
    await page.goto("/");

    // These are the dimensions that used to come back 7% *bigger*: a short
    // clip whose source encoding is already efficient enough that a re-encode
    // gains nothing.
    await generateAndDrop(page, "already-efficient.webm", {
      durationSec: 5,
      width: 640,
      height: 360,
      withAudio: true,
      jitter: true,
    });

    await expect(page.getByText("Length")).toBeVisible({ timeout: 120_000 });

    const currentSize = await page.getByTestId("current-size").innerText();
    const sourceKb = readKb(currentSize);
    expect(sourceKb, `could not read current size from "${currentSize}"`).toBeGreaterThan(0);

    await selectQuality(page, "balanced");
    await page.getByRole("button", { name: /^Compress$/ }).click();
    await expect(resultSummary(page)).toBeVisible({ timeout: 240_000 });

    const summary = await resultSummary(page).innerText();
    console.log("NEVER-BIGGER:", summary);

    // The invariant, however the encoder happened to perform: a compressor
    // must not hand back something larger than it was given.
    expect(summary, "reported a bigger file").not.toMatch(/bigger/);
    const outputKb = readKb(summary.split("→")[1] ?? "");
    expect(outputKb).toBeLessThanOrEqual(sourceKb);

    // If the encode did come out bigger, the original must be what we return.
    if (/about the same/.test(summary)) {
      const keptOriginal = lines.some((line) => line.includes("returning the original untouched"));
      if (keptOriginal) {
        await expect(page.getByText(/given you\s+the original back/)).toBeVisible();
      }
    }
  });

  test("the compress button is on screen as soon as a video loads", async ({ page }) => {
    // A phone-sized viewport: the button used to sit below four panels of
    // settings, so it was off-screen exactly when it was wanted.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/");

    await generateAndDrop(page, "on-screen.webm", {
      durationSec: 6,
      width: 640,
      height: 360,
      withAudio: true,
      jitter: false,
    });

    const compress = page.getByRole("button", { name: /^Compress$/ });
    await expect(compress).toBeVisible({ timeout: 120_000 });

    const box = await compress.boundingBox();
    expect(box, "compress button has no box").toBeTruthy();
    expect(box!.y + box!.height, "compress button is below the fold").toBeLessThanOrEqual(844);
  });

  test("only one of the two preview players carries audio", async ({ page }) => {
    await page.goto("/");

    await generateAndDrop(page, "one-audio.webm", {
      durationSec: 5,
      width: 320,
      height: 180,
      withAudio: true,
      jitter: false,
    });

    await expect(page.getByText("Length")).toBeVisible({ timeout: 120_000 });
    await selectQuality(page, "balanced");
    await page.getByRole("button", { name: /^Compress$/ }).click();
    await expect(resultSummary(page)).toBeVisible({ timeout: 240_000 });

    // Two audible players means hearing the same audio twice, a few
    // milliseconds apart — it sounds like the compression broke the sound.
    const muted = await page.locator("video").evaluateAll((videos) =>
      videos.map((v) => (v as HTMLVideoElement).muted),
    );
    expect(muted.length).toBe(2);
    expect(muted.filter((m) => !m).length, "both players are audible").toBe(1);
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

    // 20 KB over 8 seconds is far below any watchable bitrate.
    await page.getByRole("button", { name: "KB", exact: true }).click();
    await sizeField(page).fill("20");

    await expect(page.getByText(/too small for a video this long/)).toBeVisible();
    await expect(page.getByRole("button", { name: /^Compress$/ })).toHaveCount(0);
  });
});
