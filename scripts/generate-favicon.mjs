/**
 * Renders src/app/icon.svg to the raster formats Next.js's favicon and
 * apple-icon conventions need, using the pre-installed Chromium rather than
 * pulling in an image library just for this.
 *
 * favicon.ico is built by wrapping a 32x32 PNG render directly in an ICO
 * container — modern ICO readers accept a PNG payload per-image, which is
 * far simpler than encoding legacy BMP/AND-mask entries by hand and every
 * browser and OS in current use supports it.
 */
import { chromium } from "playwright-core";
import { readFile, writeFile } from "node:fs/promises";

const appDir = new URL("../src/app/", import.meta.url);
const svg = await readFile(new URL("icon.svg", appDir), "utf8");

async function renderPng(size, { transparentCorners }) {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH ?? "/opt/pw-browsers/chromium",
  });
  try {
    const page = await browser.newPage({ viewport: { width: size, height: size } });
    await page.setContent(
      `<!doctype html><style>html,body{margin:0;padding:0}svg{display:block}</style>${svg}`,
    );
    await page.locator("svg").evaluate(
      (el, s) => {
        el.setAttribute("width", String(s));
        el.setAttribute("height", String(s));
      },
      size,
    );
    // omitBackground also forces an alpha channel onto the PNG, which
    // Turbopack's ICO decoder requires ("not in RGBA format" otherwise) even
    // though nothing here is actually transparent past the rounded corners.
    // iOS's home-screen icon should stay a solid square rather than pick up
    // a transparent (often black-rendering) corner, so it opts out.
    return await page.screenshot({ omitBackground: transparentCorners });
  } finally {
    await browser.close();
  }
}

/** Wraps one PNG buffer as a single-image .ico container. */
function pngToIco(png, size) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type: icon
  header.writeUInt16LE(1, 4); // one image

  const entry = Buffer.alloc(16);
  entry.writeUInt8(size >= 256 ? 0 : size, 0); // width, 0 means 256
  entry.writeUInt8(size >= 256 ? 0 : size, 1); // height
  entry.writeUInt8(0, 2); // no palette
  entry.writeUInt8(0, 3); // reserved
  entry.writeUInt16LE(1, 4); // colour planes
  entry.writeUInt16LE(32, 6); // bits per pixel
  entry.writeUInt32LE(png.length, 8); // image data size
  entry.writeUInt32LE(header.length + entry.length, 12); // offset

  return Buffer.concat([header, entry, png]);
}

const png32 = await renderPng(32, { transparentCorners: true });
await writeFile(new URL("favicon.ico", appDir), pngToIco(png32, 32));
console.log("[favicon] wrote src/app/favicon.ico (32x32)");

const png180 = await renderPng(180, { transparentCorners: false });
await writeFile(new URL("apple-icon.png", appDir), png180);
console.log("[favicon] wrote src/app/apple-icon.png (180x180)");
