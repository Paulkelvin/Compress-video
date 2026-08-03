/**
 * Exercises the image worker in a real browser against generated fixtures:
 * a photo-like gradient, a screenshot-like graphic, and a JPEG carrying an
 * EXIF orientation tag and an ICC profile.
 *
 * Answers the questions that matter before any UI is built — do the codecs
 * load, is orientation applied, does the colour profile survive, and how long
 * does a 12MP photo take.
 */
import { chromium } from "@playwright/test";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:4321";

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH ?? "/opt/pw-browsers/chromium",
});
const page = await browser.newPage();
page.on("console", (m) => console.log(`[${m.type()}]`, m.text()));
page.on("pageerror", (e) => console.log("[pageerror]", e.message));
await page.goto(BASE_URL);

const results = await page.evaluate(async () => {
  // --- fixtures, built in the page -----------------------------------------

  /**
   * A photo-like image: overlapping colour fields, fine texture at several
   * scales, and per-channel noise. A single gradient plus uniform noise is not
   * representative — it produces very few distinct colours and misleads any
   * content detector.
   */
  function photoCanvas(w, h) {
    const canvas = new OffscreenCanvas(w, h);
    const c = canvas.getContext("2d");
    const gradient = c.createLinearGradient(0, 0, w, h);
    gradient.addColorStop(0, "#1b3a6b");
    gradient.addColorStop(0.45, "#c96f2a");
    gradient.addColorStop(1, "#f2e7c9");
    c.fillStyle = gradient;
    c.fillRect(0, 0, w, h);

    // Soft blobs of varied hue, the way a real scene has objects in it.
    for (let i = 0; i < 90; i++) {
      const radius = (Math.random() * Math.min(w, h)) / 4 + 20;
      const x = Math.random() * w;
      const y = Math.random() * h;
      const blob = c.createRadialGradient(x, y, 0, x, y, radius);
      const hue = Math.floor(Math.random() * 360);
      blob.addColorStop(0, `hsla(${hue}, 65%, 55%, 0.5)`);
      blob.addColorStop(1, `hsla(${hue}, 65%, 55%, 0)`);
      c.fillStyle = blob;
      c.fillRect(x - radius, y - radius, radius * 2, radius * 2);
    }

    // Independent per-channel noise, so almost no two neighbours match exactly.
    const img = c.getImageData(0, 0, w, h);
    for (let i = 0; i < img.data.length; i += 4) {
      img.data[i] += (Math.random() - 0.5) * 30;
      img.data[i + 1] += (Math.random() - 0.5) * 30;
      img.data[i + 2] += (Math.random() - 0.5) * 30;
    }
    c.putImageData(img, 0, 0);
    return canvas;
  }

  /** A screenshot-ish image: flat blocks and hard-edged text. */
  function graphicCanvas(w, h) {
    const canvas = new OffscreenCanvas(w, h);
    const c = canvas.getContext("2d");
    c.fillStyle = "#ffffff";
    c.fillRect(0, 0, w, h);
    c.fillStyle = "#1f6feb";
    c.fillRect(0, 0, w, 64);
    c.fillStyle = "#111827";
    c.font = "28px monospace";
    for (let row = 0; row < 12; row++) {
      c.fillText("const value = compress(input, { quality: 82 });", 24, 120 + row * 44);
    }
    return canvas;
  }

  async function toBytes(canvas, type, quality) {
    const blob = await canvas.convertToBlob({ type, quality });
    return new Uint8Array(await blob.arrayBuffer());
  }

  /**
   * Adds only an EXIF orientation tag. The colour profile comes from the
   * canvas encoder itself — a real sRGB profile written by a real encoder is a
   * far better test than a fabricated one, and injecting a second profile
   * alongside it would produce a file no encoder would ever emit.
   */
  function addExif(jpeg, orientation) {
    const enc = new TextEncoder();
    const exif = new Uint8Array(6 + 8 + 2 + 12 + 4);
    exif.set(enc.encode("Exif"), 0);
    const v = new DataView(exif.buffer);
    exif[6] = 0x49; exif[7] = 0x49; // "II", little-endian
    v.setUint16(8, 42, true);
    v.setUint32(10, 8, true);
    v.setUint16(14, 1, true);   // one IFD entry
    v.setUint16(16, 0x0112, true); // Orientation
    v.setUint16(18, 3, true);   // SHORT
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

  /** Pulls the ICC profile back out of a JPEG, respecting chunk order. */
  function readIcc(bytes) {
    const chunks = [];
    let offset = 2;
    while (offset < bytes.length - 1) {
      if (bytes[offset] !== 0xff) break;
      const marker = bytes[offset + 1];
      if (marker === 0xd8 || marker === 0xd9 || marker === 0x01 || marker === 0xff) {
        offset += 2;
        continue;
      }
      if (marker === 0xda) break;
      const len = (bytes[offset + 2] << 8) | bytes[offset + 3];
      if (marker === 0xe2) {
        const tag = String.fromCharCode(...bytes.subarray(offset + 4, offset + 16));
        if (tag === "ICC_PROFILE\0") {
          chunks.push({ index: bytes[offset + 16], data: bytes.subarray(offset + 18, offset + 2 + len) });
        }
      }
      offset += 2 + len;
    }
    if (chunks.length === 0) return null;
    chunks.sort((a, b) => a.index - b.index);
    const total = chunks.reduce((sum, c) => sum + c.data.length, 0);
    const joined = new Uint8Array(total);
    let at = 0;
    for (const c of chunks) { joined.set(c.data, at); at += c.data.length; }
    return joined;
  }

  // --- drive the worker ----------------------------------------------------

  const worker = new Worker("/codecs/image.worker.js", { type: "module" });
  let seq = 0;
  const call = (message, transfer) =>
    new Promise((resolve, reject) => {
      const id = `probe-${seq++}`;
      const onMessage = (event) => {
        if (event.data.id !== id) return;
        worker.removeEventListener("message", onMessage);
        if (event.data.type === "error") reject(new Error(event.data.message));
        else resolve(event.data);
      };
      worker.addEventListener("message", onMessage);
      worker.postMessage({ ...message, id }, transfer ?? []);
    });

  const settings = {
    mode: "quality",
    fidelity: "looksIdentical",
    targetSizeBytes: null,
    sizeUnit: "KB",
    quality: "balanced",
    format: "keep",
    maxDimension: "original",
    advancedEnabled: false,
    advanced: { stripMetadata: false, chromaSubsample: 2, avifSpeed: 6 },
  };

  const out = [];

  // 1. A 12MP photo: timing and reduction at the default.
  {
    const canvas = photoCanvas(4000, 3000);
    const bytes = await toBytes(canvas, "image/jpeg", 0.92);
    const file = new File([bytes], "photo-12mp.jpg", { type: "image/jpeg" });
    const started = performance.now();
    const probed = await call({ type: "probe", file });
    const probeMs = performance.now() - started;
    const result = await call({ type: "compress", file, meta: probed.meta, settings });
    out.push({
      case: "12MP photo, default quality",
      megapixels: +((probed.meta.width * probed.meta.height) / 1e6).toFixed(1),
      content: probed.meta.content,
      probeMs: Math.round(probeMs),
      encodeMs: Math.round(result.encodeMs),
      inKb: Math.round(file.size / 1024),
      outKb: Math.round(result.data.length / 1024),
      reduction: `${Math.round((1 - result.data.length / file.size) * 100)}%`,
      format: result.format,
    });
  }

  // 2. Orientation applied, and the encoder's own colour profile preserved.
  {
    const canvas = photoCanvas(800, 400); // landscape, so a rotation is visible
    const plain = await toBytes(canvas, "image/jpeg", 0.9);
    const sourceIcc = readIcc(plain);
    const bytes = addExif(plain, 6);
    const file = new File([bytes], "rotated.jpg", { type: "image/jpeg" });
    const probed = await call({ type: "probe", file });
    const result = await call({ type: "compress", file, meta: probed.meta, settings });
    const outIcc = readIcc(result.data);

    const iccIntact =
      sourceIcc !== null &&
      outIcc !== null &&
      outIcc.length === sourceIcc.length &&
      outIcc.every((b, i) => b === sourceIcc[i]);

    out.push({
      case: "orientation 6 + the encoder's own ICC profile",
      reportedOrientation: probed.meta.orientation,
      source: "800x400 landscape",
      probed: `${probed.meta.width}x${probed.meta.height}`,
      // Orientation 6 is a quarter turn, so the result must read as portrait.
      rotationApplied: probed.meta.height > probed.meta.width,
      sourceIccBytes: sourceIcc ? sourceIcc.length : 0,
      outputIccBytes: outIcc ? outIcc.length : 0,
      iccSurvivedIntact: iccIntact,
    });
  }

  // 3. Content detection on a screenshot.
  {
    const canvas = graphicCanvas(1200, 700);
    const bytes = await toBytes(canvas, "image/png");
    const file = new File([bytes], "screenshot.png", { type: "image/png" });
    const probed = await call({ type: "probe", file });
    out.push({
      case: "screenshot",
      content: probed.meta.content,
      colours: probed.meta.uniqueColours,
      recommended: probed.meta.recommendedFormat,
    });
  }

  // 4. Detection on a photo.
  {
    const canvas = photoCanvas(1200, 800);
    const bytes = await toBytes(canvas, "image/jpeg", 0.9);
    const file = new File([bytes], "photo.jpg", { type: "image/jpeg" });
    const probed = await call({ type: "probe", file });
    out.push({
      case: "photo detection",
      content: probed.meta.content,
      colours: probed.meta.uniqueColours,
      recommended: probed.meta.recommendedFormat,
    });
  }

  // 5. An already-tiny JPEG must not grow.
  {
    const canvas = photoCanvas(64, 64);
    const bytes = await toBytes(canvas, "image/jpeg", 0.3);
    const file = new File([bytes], "tiny.jpg", { type: "image/jpeg" });
    const probed = await call({ type: "probe", file });
    const result = await call({ type: "compress", file, meta: probed.meta, settings });
    out.push({
      case: "already-optimised tiny jpeg",
      inBytes: file.size,
      outBytes: result.data.length,
      keptOriginal: result.keptOriginal,
      neverLarger: result.data.length <= file.size,
    });
  }

  // 6. Target size, via the binary search.
  {
    const canvas = photoCanvas(2000, 1500);
    const bytes = await toBytes(canvas, "image/jpeg", 0.95);
    const file = new File([bytes], "target.jpg", { type: "image/jpeg" });
    const probed = await call({ type: "probe", file });
    const target = 200 * 1024;
    const result = await call({
      type: "compress",
      file,
      meta: probed.meta,
      settings: { ...settings, mode: "targetSize", targetSizeBytes: target },
    });
    out.push({
      case: "target 200KB",
      outKb: Math.round(result.data.length / 1024),
      underTarget: result.data.length <= target,
      attempts: result.attempts,
    });
  }

  worker.terminate();
  return out;
});

console.log(JSON.stringify(results, null, 2));
await browser.close();
