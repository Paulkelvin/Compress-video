/**
 * Narrows down two failures: whether mozjpeg's decoder rotates for us, and
 * where the ICC profile is being lost.
 */
import { chromium } from "@playwright/test";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:4321";
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH ?? "/opt/pw-browsers/chromium",
});
const page = await browser.newPage();
page.on("pageerror", (e) => console.log("[pageerror]", e.message));
await page.goto(BASE_URL);

const results = await page.evaluate(async () => {
  const { default: decodeJpeg, init: initJpegDecode } = await import(
    "/codecs/probe-jpeg-decode.js"
  );
  await initJpegDecode({ locateFile: (p) => `/codecs/${p}` });

  const enc = new TextEncoder();
  function addExif(jpeg, orientation) {
    const exif = new Uint8Array(6 + 8 + 2 + 12 + 4);
    exif.set(enc.encode("Exif"), 0);
    const v = new DataView(exif.buffer);
    exif[6] = 0x49; exif[7] = 0x49;
    v.setUint16(8, 42, true);
    v.setUint32(10, 8, true);
    v.setUint16(14, 1, true);
    v.setUint16(16, 0x0112, true);
    v.setUint16(18, 3, true);
    v.setUint32(20, 1, true);
    v.setUint16(24, orientation, true);
    v.setUint32(28, 0, true);
    const out = new Uint8Array(jpeg.length + exif.length + 4);
    out.set(jpeg.subarray(0, 2), 0);
    out[2] = 0xff; out[3] = 0xe1;
    out[4] = ((exif.length + 2) >> 8) & 0xff;
    out[5] = (exif.length + 2) & 0xff;
    out.set(exif, 6);
    out.set(jpeg.subarray(2), 6 + exif.length);
    return out;
  }

  const canvas = new OffscreenCanvas(800, 400);
  const c = canvas.getContext("2d");
  c.fillStyle = "#3366aa";
  c.fillRect(0, 0, 800, 400);
  const blob = await canvas.convertToBlob({ type: "image/jpeg", quality: 0.9 });
  const plain = new Uint8Array(await blob.arrayBuffer());
  const withExif = addExif(plain, 6); // a quarter turn

  const buf = () => withExif.buffer.slice(withExif.byteOffset, withExif.byteOffset + withExif.byteLength);

  const preserveTrue = await decodeJpeg(buf(), { preserveOrientation: true });
  const preserveFalse = await decodeJpeg(buf(), { preserveOrientation: false });

  return {
    source: "800x400 landscape, EXIF orientation 6",
    preserveOrientationTrue: `${preserveTrue.width}x${preserveTrue.height}`,
    preserveOrientationFalse: `${preserveFalse.width}x${preserveFalse.height}`,
  };
});

console.log(JSON.stringify(results, null, 2));
await browser.close();
