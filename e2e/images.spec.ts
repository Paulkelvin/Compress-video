import { expect, test, type ConsoleMessage, type Page } from "@playwright/test";
import { makeImageInPage, makeAnimatedGifInPage, type MakeImageOptions } from "./fixtures/make-image";

function resultSummary(page: Page) {
  return page.getByTestId("result-summary");
}

function collectLogs(page: Page) {
  const lines: string[] = [];
  page.on("console", (message: ConsoleMessage) => lines.push(message.text()));
  page.on("pageerror", (error) => lines.push(`PAGEERROR: ${error.message}`));
  return lines;
}

/** Pulls a size in KB out of the "1.2 MB" / "948 KB" strings on screen. */
function readKb(text: string): number {
  const match = /([\d.]+)\s*(B|KB|MB)/.exec(text);
  if (!match) return 0;
  const value = Number(match[1]);
  if (match[2] === "MB") return value * 1024;
  if (match[2] === "B") return value / 1024;
  return value;
}

async function generateAndDrop(page: Page, name: string, options: MakeImageOptions) {
  const bytes = await page.evaluate(makeImageInPage, options);
  expect(bytes.length, "fixture generator produced no data").toBeGreaterThan(500);
  await page.setInputFiles('input[type="file"]', {
    name,
    mimeType: options.type === "png" ? "image/png" : "image/jpeg",
    buffer: Buffer.from(bytes),
  });
  return bytes.length;
}

test.describe("image compression", () => {
  test("a photo compresses and can be inspected side by side", async ({ page }) => {
    const lines = collectLogs(page);
    await page.goto("/");

    await generateAndDrop(page, "holiday.jpg", {
      width: 1600,
      height: 1200,
      kind: "photo",
      type: "jpeg",
      quality: 0.92,
    });

    await expect(page.getByText("How small does it need to be?")).toBeVisible({ timeout: 60_000 });

    // The detector should call this a photo and suggest JPEG.
    const probeLine = lines.find((line) => line.includes("[image]"));
    expect(probeLine, "no probe line").toBeTruthy();
    expect(probeLine).toContain("content=photo");

    await page.getByRole("button", { name: /^Compress$/ }).click();
    await expect(resultSummary(page)).toBeVisible({ timeout: 120_000 });

    const summary = await resultSummary(page).innerText();
    console.log("PHOTO:", summary);
    expect(summary).toMatch(/smaller/);

    // The pixel-peep view is what makes "no visible loss" checkable.
    await expect(page.getByRole("button", { name: "4×" })).toBeVisible();
    await expect(page.getByLabel("Before and after divider position")).toBeVisible();
  });

  test("a screenshot is recognised as a graphic and steered away from JPEG", async ({ page }) => {
    const lines = collectLogs(page);
    await page.goto("/");

    await generateAndDrop(page, "screenshot.png", {
      width: 1200,
      height: 800,
      kind: "graphic",
      type: "png",
    });

    await expect(page.getByText("How small does it need to be?")).toBeVisible({ timeout: 60_000 });

    const probeLine = lines.find((line) => line.includes("[image]"));
    expect(probeLine).toContain("content=graphic");
    // JPEG would put ringing around every letter, so it must not be the advice.
    await expect(page.getByText(/screenshot or graphic/)).toBeVisible();
  });

  test("a typed target size is met", async ({ page }) => {
    await page.goto("/");

    await generateAndDrop(page, "big.jpg", {
      width: 2000,
      height: 1500,
      kind: "photo",
      type: "jpeg",
      quality: 0.95,
    });

    await expect(page.getByText("How small does it need to be?")).toBeVisible({ timeout: 60_000 });

    await page.getByRole("button", { name: "KB", exact: true }).click();
    await page.getByRole("spinbutton", { name: /Size you need/ }).fill("150");
    await page.getByRole("button", { name: /^Compress$/ }).click();

    await expect(resultSummary(page)).toBeVisible({ timeout: 120_000 });
    const summary = await resultSummary(page).innerText();
    console.log("TARGET:", summary);

    const outKb = readKb(summary.split("→")[1] ?? "");
    expect(outKb).toBeLessThanOrEqual(150);
  });

  test("an already-small image is never made larger", async ({ page }) => {
    await page.goto("/");

    await generateAndDrop(page, "tiny.jpg", {
      width: 120,
      height: 90,
      kind: "photo",
      type: "jpeg",
      quality: 0.4,
    });

    await expect(page.getByText("How small does it need to be?")).toBeVisible({ timeout: 60_000 });

    // Aim below what is achievable so the encoder has to give up gracefully.
    await page.getByRole("button", { name: "KB", exact: true }).click();
    await page.getByRole("spinbutton", { name: /Size you need/ }).fill("1");

    const compress = page.getByRole("button", { name: /^Compress$/ });
    if (await compress.isVisible().catch(() => false)) {
      await compress.click();
      await expect(resultSummary(page)).toBeVisible({ timeout: 120_000 });
      const summary = await resultSummary(page).innerText();
      console.log("TINY:", summary);
      expect(summary, "reported a bigger file").not.toMatch(/bigger/);
    } else {
      // Refusing outright is an equally correct outcome for an impossible ask.
      await expect(page.getByTestId("no-reduction").or(page.getByText(/already small enough/i)))
        .toBeVisible();
    }
  });

  test("typing a KB-sized number while the unit is still on MB offers a fix, not a dead end", async ({
    page,
  }) => {
    await page.goto("/");

    // Large enough that the default target lands on MB, the way a phone
    // photo does — this is the "6MB photo, want it at 800KB" report.
    await generateAndDrop(page, "big.jpg", {
      width: 4200,
      height: 3150,
      kind: "photo",
      type: "jpeg",
      quality: 0.98,
    });
    await expect(page.getByText("How small does it need to be?")).toBeVisible({ timeout: 60_000 });
    await expect(page.getByRole("button", { name: "MB", exact: true })).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    // Typed as if meaning KB, but the toggle was never switched off MB.
    await page.getByRole("spinbutton", { name: /Size you need/ }).fill("800");

    // No dead end: a named fix appears instead of a silent "already small
    // enough" with no way to actually compress.
    await expect(page.getByRole("button", { name: /^Compress$/ })).toHaveCount(0);
    await page.getByRole("button", { name: "Use KB instead" }).click();

    await expect(page.getByRole("button", { name: "KB", exact: true })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(page.getByRole("spinbutton", { name: /Size you need/ })).toHaveValue("800");
    await expect(page.getByRole("button", { name: /^Compress$/ })).toBeVisible();
  });

  test("a PNG photo with default settings auto-switches format to hit an exact size", async ({
    page,
  }) => {
    await page.goto("/");

    // PNG re-packs losslessly here — no quality dial — so it can never hit a
    // byte target. Nobody chose PNG on this path; it's only there because
    // "keep original" inherited it from the source file, so forcing a
    // decision onto the user (even a one-click one) is the wrong trade. This
    // is the "no Compress button after uploading and specifying KB" report —
    // the fix is to just make it small, quietly.
    await generateAndDrop(page, "screenshot.png", {
      width: 1600,
      height: 1200,
      kind: "photo",
      type: "png",
    });
    await expect(page.getByText("How small does it need to be?")).toBeVisible({ timeout: 60_000 });

    await page.getByRole("button", { name: "KB", exact: true }).click();
    await page.getByRole("spinbutton", { name: /Size you need/ }).fill("300");

    // No dialog, no fix-it button to click — it should just work.
    await expect(page.getByRole("button", { name: /^Switch to/ })).toHaveCount(0);
    await page.getByRole("button", { name: /^Compress$/ }).click();
    await expect(resultSummary(page)).toBeVisible({ timeout: 120_000 });

    // Told afterward, not asked beforehand.
    await expect(page.getByText(/Saved as JPEG rather than PNG/i)).toBeVisible();
  });

  test("choosing PNG explicitly for a size target still blocks, with a fix offered", async ({
    page,
  }) => {
    await page.goto("/");

    await generateAndDrop(page, "photo.jpg", {
      width: 1600,
      height: 1200,
      kind: "photo",
      type: "jpeg",
      quality: 0.9,
    });
    await expect(page.getByText("How small does it need to be?")).toBeVisible({ timeout: 60_000 });

    // An explicit choice, unlike PNG only ever being inherited from "keep
    // original" — this one the app should not override on its own.
    await page.getByLabel("Save as").selectOption("png");
    await page.getByRole("button", { name: "KB", exact: true }).click();
    await page.getByRole("spinbutton", { name: /Size you need/ }).fill("300");

    await expect(page.getByRole("button", { name: /^Compress$/ })).toHaveCount(0);
    const fix = page.getByRole("button", { name: /^Switch to (JPEG|WEBP)$/ });
    await expect(fix).toBeVisible();
    await fix.click();

    await expect(page.getByRole("button", { name: /^Compress$/ })).toBeVisible();
  });

  test("an animated GIF is refused rather than flattened", async ({ page }) => {
    await page.goto("/");

    const bytes = await page.evaluate(makeAnimatedGifInPage);
    await page.setInputFiles('input[type="file"]', {
      name: "animation.gif",
      mimeType: "image/gif",
      buffer: Buffer.from(bytes),
    });

    // Refused on sight rather than after the user has picked settings, and
    // certainly rather than silently flattened to one frame.
    await expect(page.getByText(/animated GIF/i)).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText("How small does it need to be?")).toBeHidden();
  });

  test("a picture and a video can sit in the same queue", async ({ page }) => {
    await page.goto("/");

    await generateAndDrop(page, "one.jpg", {
      width: 800,
      height: 600,
      kind: "photo",
      type: "jpeg",
      quality: 0.9,
    });
    await expect(page.getByText("How small does it need to be?")).toBeVisible({ timeout: 60_000 });

    const bytes = await page.evaluate(makeImageInPage, {
      width: 640,
      height: 480,
      kind: "photo",
      type: "png",
    } as MakeImageOptions);
    await page.setInputFiles('input[type="file"]', {
      name: "two.png",
      mimeType: "image/png",
      buffer: Buffer.from(bytes),
    });

    // Both files appear in the one queue, each selectable. Anchored at the
    // start of the name so the row's own "Remove one.jpg" button doesn't match.
    await expect(page.getByRole("button", { name: /^one\.jpg/ })).toBeVisible();
    await expect(page.getByRole("button", { name: /^two\.png/ })).toBeVisible();
    await expect(page.getByRole("button", { name: /Compress all 2/ })).toBeVisible();
  });

  /**
   * Every non-JPEG encoder in @jsquash picks a different wasm build at
   * runtime depending on what the browser supports — SIMD for WebP, threads
   * for AVIF and oxipng (PNG's optimiser) — and each of those builds needs
   * extra files (a pthread .worker.js sidecar, a second wasm binary) beyond
   * the one each package ships as its "main" file. Detection nearly always
   * picks the fast build in a real browser, so a suite that only ever
   * exercises JPEG never notices the fast build was never wired up: a real
   * user gets "WebAssembly.Module doesn't parse at byte 0" the first time
   * they touch anything but JPEG. These three complete a real encode in
   * each of the formats that hit this, rather than only checking a
   * recommendation banner as the tests above do.
   */
  test("a WebP encode actually completes, not just recommended", async ({ page }) => {
    await page.goto("/");
    await generateAndDrop(page, "screenshot.png", {
      width: 1200,
      height: 800,
      kind: "graphic",
      type: "png",
    });
    await expect(page.getByText("How small does it need to be?")).toBeVisible({ timeout: 60_000 });

    await page.getByRole("button", { name: "KB", exact: true }).click();
    await page.getByRole("spinbutton", { name: /Size you need/ }).fill("50");
    await page.getByRole("button", { name: /^Compress$/ }).click();

    await expect(resultSummary(page)).toBeVisible({ timeout: 60_000 });
    expect(await resultSummary(page).innerText()).toMatch(/smaller/);
  });

  test("PNG's optimiser (oxipng) actually completes", async ({ page }) => {
    await page.goto("/");
    await generateAndDrop(page, "photo.png", {
      width: 1200,
      height: 800,
      kind: "photo",
      type: "png",
    });
    await expect(page.getByText("How small does it need to be?")).toBeVisible({ timeout: 60_000 });

    // "No size in mind" for PNG goes straight to oxipng, no format switch.
    await page.getByLabel("How to choose the size").selectOption("quality");
    await page.getByRole("button", { name: /^Compress$/ }).click();

    await expect(resultSummary(page)).toBeVisible({ timeout: 60_000 });
    expect(await resultSummary(page).innerText()).toMatch(/smaller/);
  });

  test("an AVIF encode actually completes", async ({ page }) => {
    await page.goto("/");
    await generateAndDrop(page, "photo.jpg", {
      width: 1200,
      height: 800,
      kind: "photo",
      type: "jpeg",
      quality: 0.9,
    });
    await expect(page.getByText("How small does it need to be?")).toBeVisible({ timeout: 60_000 });

    await page.getByLabel("Save as").selectOption("avif");
    await page.getByLabel("How to choose the size").selectOption("quality");
    await page.getByRole("button", { name: /^Compress$/ }).click();

    await expect(resultSummary(page)).toBeVisible({ timeout: 60_000 });
    expect(await resultSummary(page).innerText()).toMatch(/smaller/);
  });
});
