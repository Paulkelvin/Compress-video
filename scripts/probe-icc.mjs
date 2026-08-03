/** Lists the marker segments of the worker's JPEG output, to find where the
 * colour profile goes missing. */
import { chromium } from "@playwright/test";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:4321";
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH ?? "/opt/pw-browsers/chromium",
});
const page = await browser.newPage();
page.on("console", (m) => console.log(`[${m.type()}]`, m.text()));
page.on("pageerror", (e) => console.log("[pageerror]", e.message));
await page.goto(BASE_URL);

const result = await page.evaluate(async () => {
  const enc = new TextEncoder();

  function addExifAndIcc(jpeg, orientation, iccLength) {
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

    const icc = new Uint8Array(iccLength);
    icc.set(enc.encode("ADBE"), 4);
    for (let i = 132; i < icc.length; i++) icc[i] = i % 251;

    const iccPayload = new Uint8Array(12 + 2 + icc.length);
    iccPayload.set(enc.encode("ICC_PROFILE\0"), 0);
    iccPayload[12] = 1;
    iccPayload[13] = 1;
    iccPayload.set(icc, 14);

    const seg = (marker, payload) => {
      const out = new Uint8Array(payload.length + 4);
      out[0] = 0xff; out[1] = marker;
      out[2] = ((payload.length + 2) >> 8) & 0xff;
      out[3] = (payload.length + 2) & 0xff;
      out.set(payload, 4);
      return out;
    };
    const app1 = seg(0xe1, exif);
    const app2 = seg(0xe2, iccPayload);
    const out = new Uint8Array(jpeg.length + app1.length + app2.length);
    out.set(jpeg.subarray(0, 2), 0);
    out.set(app1, 2);
    out.set(app2, 2 + app1.length);
    out.set(jpeg.subarray(2), 2 + app1.length + app2.length);
    return { bytes: out, icc };
  }

  function listSegments(bytes) {
    const out = [];
    let offset = 2;
    while (offset < bytes.length - 1) {
      if (bytes[offset] !== 0xff) { out.push({ note: `desync at ${offset}` }); break; }
      const marker = bytes[offset + 1];
      if (marker === 0xd8 || marker === 0xd9 || marker === 0x01 || marker === 0xff) {
        offset += 2;
        continue;
      }
      if (marker === 0xda) { out.push({ marker: "SOS" }); break; }
      const len = (bytes[offset + 2] << 8) | bytes[offset + 3];
      const tag = String.fromCharCode(...bytes.subarray(offset + 4, offset + 4 + 12));
      out.push({ marker: `0x${marker.toString(16)}`, len, tag: tag.replace(/[^\x20-\x7e]/g, ".") });
      offset += 2 + len;
    }
    return out;
  }

  const canvas = new OffscreenCanvas(600, 400);
  const c = canvas.getContext("2d");
  const g = c.createLinearGradient(0, 0, 600, 400);
  g.addColorStop(0, "#204080"); g.addColorStop(1, "#e0b070");
  c.fillStyle = g; c.fillRect(0, 0, 600, 400);
  const blob = await canvas.convertToBlob({ type: "image/jpeg", quality: 0.9 });
  const plain = new Uint8Array(await blob.arrayBuffer());

  const worker = new Worker("/codecs/image.worker.js", { type: "module" });
  let seq = 0;
  const call = (message) =>
    new Promise((resolve, reject) => {
      const id = `icc-${seq++}`;
      const onMessage = (event) => {
        if (event.data.id !== id) return;
        worker.removeEventListener("message", onMessage);
        if (event.data.type === "error") reject(new Error(event.data.message));
        else resolve(event.data);
      };
      worker.addEventListener("message", onMessage);
      worker.postMessage({ ...message, id });
    });

  const settings = {
    mode: "quality", fidelity: "looksIdentical", targetSizeBytes: null, sizeUnit: "KB",
    quality: "balanced", format: "keep", maxDimension: "original",
    advancedEnabled: false, advanced: { stripMetadata: false, chromaSubsample: 2, avifSpeed: 6 },
  };

  const report = [];
  for (const iccLength of [400, 70000]) {
    const { bytes, icc } = addExifAndIcc(plain, 6, iccLength);
    const file = new File([bytes], `icc-${iccLength}.jpg`, { type: "image/jpeg" });
    const probed = await call({ type: "probe", file });
    const out = await call({ type: "compress", file, meta: probed.meta, settings });

    // Reassemble the profile from the output the same way the app would.
    const chunks = [];
    let offset = 2;
    const o = out.data;
    while (offset < o.length - 1) {
      if (o[offset] !== 0xff) break;
      const marker = o[offset + 1];
      if (marker === 0xd8 || marker === 0xd9 || marker === 0x01 || marker === 0xff) { offset += 2; continue; }
      if (marker === 0xda) break;
      const len = (o[offset + 2] << 8) | o[offset + 3];
      if (marker === 0xe2) {
        const tag = String.fromCharCode(...o.subarray(offset + 4, offset + 16));
        if (tag === "ICC_PROFILE\0") chunks.push(o.subarray(offset + 18, offset + 2 + len));
      }
      offset += 2 + len;
    }
    const total = chunks.reduce((s, ch) => s + ch.length, 0);
    const joined = new Uint8Array(total);
    let at = 0;
    for (const ch of chunks) { joined.set(ch, at); at += ch.length; }

    report.push({
      iccLength,
      inputSegments: listSegments(bytes),
      outputSegments: listSegments(out.data),
      probeSawIcc: probed.meta.hasIccProfile,
      recoveredLength: total,
      intact: total === icc.length && joined.every((b, i) => b === icc[i]),
    });
  }

  worker.terminate();
  return report;
});

console.log(JSON.stringify(result, null, 2));
await browser.close();
