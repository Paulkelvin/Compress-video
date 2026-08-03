import { expect, test } from "@playwright/test";
import { makeImageInPage } from "./fixtures/make-image";

/**
 * The refinement panels (picture size / format, trim / speed / picture and
 * sound) fold behind "More settings" on a phone, since the action card above
 * them already does the whole job without opening it — and stay open by
 * default on a screen wide enough to spare the room. See
 * CollapsibleSection.tsx.
 */

async function dropPhoto(page: import("@playwright/test").Page) {
  await page.goto("/");
  const bytes = await page.evaluate(makeImageInPage, {
    width: 1200,
    height: 900,
    kind: "photo",
    type: "jpeg",
    quality: 0.9,
  });
  await page.setInputFiles('input[type="file"]', {
    name: "photo.jpg",
    mimeType: "image/jpeg",
    buffer: Buffer.from(bytes),
  });
  await expect(page.getByText("How small does it need to be?")).toBeVisible({ timeout: 60_000 });
}

test.describe("responsive layout", () => {
  test("on a phone, settings stay collapsed and Compress is reachable without scrolling", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await dropPhoto(page);

    const compressBox = await page.getByRole("button", { name: /^Compress$/ }).boundingBox();
    expect(compressBox!.y).toBeLessThan(844);

    await expect(page.getByLabel("Longest edge")).toBeHidden();
    await page.getByText("More picture settings").click();
    await expect(page.getByLabel("Longest edge")).toBeVisible();
  });

  test("on a wide screen, settings are open by default", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await dropPhoto(page);

    await expect(page.getByLabel("Longest edge")).toBeVisible();
  });
});
