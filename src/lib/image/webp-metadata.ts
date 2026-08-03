/**
 * Adding a colour profile to a WebP the encoder produced without one.
 *
 * libwebp emits a plain RIFF container holding a single VP8 (lossy) or VP8L
 * (lossless) chunk, which has nowhere to put a profile. Carrying one means
 * promoting the file to the extended format: a VP8X chunk stating what else is
 * present, then an ICCP chunk, then the original image chunk.
 *
 * Without this, converting a Display P3 photo to WebP hands the viewer P3
 * values with no profile, so they get read as sRGB and the colours shift.
 */

const RIFF = "RIFF";
const WEBP = "WEBP";
/** Bit 5 of the VP8X flags means "an ICC profile follows". */
const ICC_FLAG = 0x20;
const ALPHA_FLAG = 0x10;

function readFourCC(bytes: Uint8Array, offset: number): string {
  return String.fromCharCode(bytes[offset], bytes[offset + 1], bytes[offset + 2], bytes[offset + 3]);
}

function writeFourCC(view: DataView, offset: number, code: string): void {
  for (let i = 0; i < 4; i++) view.setUint8(offset + i, code.charCodeAt(i));
}

/** Chunks are padded to an even length. */
function padded(length: number): number {
  return length + (length % 2);
}

export function isWebp(bytes: Uint8Array): boolean {
  return (
    bytes.length > 12 && readFourCC(bytes, 0) === RIFF && readFourCC(bytes, 8) === WEBP
  );
}

interface WebpDimensions {
  width: number;
  height: number;
  hasAlpha: boolean;
}

/** Canvas size, which VP8X has to restate. */
function readDimensions(bytes: Uint8Array, chunk: string, payload: Uint8Array): WebpDimensions | null {
  const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);

  if (chunk === "VP8 ") {
    // Keyframe header: 3-byte frame tag, a 3-byte start code, then 16-bit
    // width and height with the top two bits used as a scale factor.
    if (payload.length < 10) return null;
    const width = view.getUint16(6, true) & 0x3fff;
    const height = view.getUint16(8, true) & 0x3fff;
    return { width, height, hasAlpha: false };
  }

  if (chunk === "VP8L") {
    // Signature byte, then 14 bits of width-1 and 14 bits of height-1.
    if (payload.length < 5) return null;
    const bits = view.getUint32(1, true);
    const width = (bits & 0x3fff) + 1;
    const height = ((bits >> 14) & 0x3fff) + 1;
    const hasAlpha = ((bits >> 28) & 1) === 1;
    return { width, height, hasAlpha };
  }

  return null;
}

/**
 * Returns a WebP carrying the profile, or the input unchanged when it can't be
 * done — a missing profile is a smaller problem than a corrupt file.
 */
export function injectWebpIcc(webp: Uint8Array, icc: Uint8Array | null): Uint8Array {
  if (!icc || icc.length === 0 || !isWebp(webp)) return webp;

  const firstChunk = readFourCC(webp, 12);
  // Already extended: leave it alone rather than guess at rewriting flags.
  if (firstChunk === "VP8X") return webp;
  if (firstChunk !== "VP8 " && firstChunk !== "VP8L") return webp;

  const chunkView = new DataView(webp.buffer, webp.byteOffset, webp.byteLength);
  const chunkSize = chunkView.getUint32(16, true);
  const payload = webp.subarray(20, 20 + chunkSize);

  const dimensions = readDimensions(webp, firstChunk, payload);
  if (!dimensions || dimensions.width <= 0 || dimensions.height <= 0) return webp;

  const imageChunk = webp.subarray(12, 12 + 8 + padded(chunkSize));
  const vp8xSize = 8 + 10;
  const iccSize = 8 + padded(icc.length);
  const bodySize = 4 /* "WEBP" */ + vp8xSize + iccSize + imageChunk.length;

  const out = new Uint8Array(8 + bodySize);
  const view = new DataView(out.buffer);

  writeFourCC(view, 0, RIFF);
  view.setUint32(4, bodySize, true);
  writeFourCC(view, 8, WEBP);

  let offset = 12;
  writeFourCC(view, offset, "VP8X");
  view.setUint32(offset + 4, 10, true);
  view.setUint8(offset + 8, ICC_FLAG | (dimensions.hasAlpha ? ALPHA_FLAG : 0));
  view.setUint8(offset + 9, 0);
  view.setUint8(offset + 10, 0);
  view.setUint8(offset + 11, 0);
  // Canvas size is stored as (value - 1) across three bytes each.
  const w = dimensions.width - 1;
  const h = dimensions.height - 1;
  view.setUint8(offset + 12, w & 0xff);
  view.setUint8(offset + 13, (w >> 8) & 0xff);
  view.setUint8(offset + 14, (w >> 16) & 0xff);
  view.setUint8(offset + 15, h & 0xff);
  view.setUint8(offset + 16, (h >> 8) & 0xff);
  view.setUint8(offset + 17, (h >> 16) & 0xff);
  offset += vp8xSize;

  writeFourCC(view, offset, "ICCP");
  view.setUint32(offset + 4, icc.length, true);
  out.set(icc, offset + 8);
  offset += iccSize;

  out.set(imageChunk, offset);
  return out;
}
